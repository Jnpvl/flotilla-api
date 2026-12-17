import { AppDataSource } from "../config/database.js";
import { PedidoComercialEstatus } from "../constants/pedido-comercial-estatus.enum.js";
import { RolUsuario } from "../constants/rol.enum.js";
import { PedidoComercial } from "../entities/pedido-comercial.entity.js";
import { PedidoComercialBackorder } from "../entities/pedido-comercial-backorder.entity.js";
import type {
  BackorderAviso,
  BackorderResumen,
  CreatePedidoComercialDto,
  PedidoComercialBackorderPublic,
  PedidoComercialListQuery,
  PedidoComercialListResult,
  PedidoComercialPublic,
  PedidoComercialUpdateContext,
  UpdatePedidoComercialDto,
} from "../interfaces/pedido-comercial.interface.js";
import {
  type BackorderLinea,
  aplicarExistenciaADetalle,
  applySurtidoOntoDetalle,
  conservarBackordersAusentesDelDetalle,
  DETALLE_MAX_LEN,
  detalleProductFingerprint,
  parsePedidoDetalle,
  stripSurtidoFromDetalle,
} from "../utils/pedido-comercial-detalle.js";
import { getClientLocalWallClock } from "../utils/client-time-context.js";
import {
  dbDateToWallClock,
  wallClockToDbDate,
} from "../utils/local-datetime.js";
import { CatalogoService } from "./catalogo.service.js";

const ESTATUS = new Set<string>(Object.values(PedidoComercialEstatus));
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isPrefacturaStatus(estatus: PedidoComercialEstatus): boolean {
  return (
    estatus === PedidoComercialEstatus.PREFACTURADO ||
    estatus === PedidoComercialEstatus.EN_FACTURACION
  );
}

/** Estatus que apartan existencia hasta que Contpaq la descuenta al facturar. */
const ESTATUS_APARTAN = [
  PedidoComercialEstatus.CAPTURADO,
  PedidoComercialEstatus.PREFACTURADO,
  PedidoComercialEstatus.EN_FACTURACION,
];

/** Solo se recorta mientras el pedido no llega a facturación. */
function validaExistencia(estatus: PedidoComercialEstatus): boolean {
  return (
    estatus === PedidoComercialEstatus.BORRADOR ||
    estatus === PedidoComercialEstatus.CAPTURADO
  );
}

function normalizeClienteCodigo(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().slice(0, 40);
  return trimmed || null;
}

export class PedidoComercialService {
  private readonly repo = AppDataSource.getRepository(PedidoComercial);
  private readonly backorderRepo = AppDataSource.getRepository(
    PedidoComercialBackorder,
  );
  private readonly catalogo = new CatalogoService();

  /** Usa el código enviado o lo resuelve en Contpaq por nombre exacto. */
  private async resolveClienteCodigo(
    clienteNombre: string,
    provided?: unknown,
  ): Promise<string | null> {
    const fromClient = normalizeClienteCodigo(provided);
    if (fromClient) return fromClient;
    return this.catalogo.resolveClienteCodigoByNombre(clienteNombre);
  }

  /** Si el pedido no tiene código, intenta vincularlo desde Contpaq y persistirlo. */
  private async backfillClienteCodigo(
    pedido: PedidoComercial,
  ): Promise<PedidoComercial> {
    if (pedido.clienteCodigo?.trim()) return pedido;
    const codigo = await this.catalogo.resolveClienteCodigoByNombre(
      pedido.clienteNombre,
    );
    if (!codigo) return pedido;
    pedido.clienteCodigo = codigo;
    await this.repo.update(pedido.id, { clienteCodigo: codigo });
    return pedido;
  }

  async findAll(
    query: PedidoComercialListQuery = {},
  ): Promise<PedidoComercialListResult> {
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
    const q = typeof query.q === "string" ? query.q.trim() : "";
    let estatus =
      typeof query.estatus === "string" &&
      query.estatus &&
      ESTATUS.has(query.estatus)
        ? query.estatus
        : "";
    const vendedorId =
      Number.isInteger(query.vendedorId) && (query.vendedorId ?? 0) > 0
        ? query.vendedorId
        : undefined;
    const excludeBorrador = query.excludeBorrador === true;

    // Facturista no ve borradores: si pide ese filtro, lista vacía
    if (excludeBorrador && estatus === PedidoComercialEstatus.BORRADOR) {
      return {
        items: [],
        total: 0,
        page,
        pageSize,
        totalPages: 1,
      };
    }

    const applyFilters = (
      qb: ReturnType<typeof this.repo.createQueryBuilder>,
    ) => {
      if (estatus) {
        qb.andWhere("p.estatus = :estatus", { estatus });
      } else if (excludeBorrador) {
        qb.andWhere("p.estatus <> :borrador", {
          borrador: PedidoComercialEstatus.BORRADOR,
        });
      }
      if (vendedorId) {
        qb.andWhere("p.vendedorId = :vendedorId", { vendedorId });
      }
      if (q) {
        qb.andWhere(
          "(LOWER(p.clienteNombre) LIKE :q OR LOWER(ISNULL(p.clienteCodigo, '')) LIKE :q OR LOWER(p.detalle) LIKE :q)",
          { q: `%${q.toLowerCase()}%` },
        );
      }
    };

    const baseWhere = this.repo.createQueryBuilder("p");
    applyFilters(baseWhere);
    const total = await baseWhere.getCount();

    const qb = this.repo
      .createQueryBuilder("p")
      .leftJoinAndSelect("p.vendedor", "vendedor")
      .orderBy("p.id", "DESC")
      .skip((page - 1) * pageSize)
      .take(pageSize);
    applyFilters(qb);

    const items = await qb.getMany();
    const enriched = await Promise.all(
      items.map((p) => this.backfillClienteCodigo(p)),
    );
    const backorders = await this.loadBackorders(enriched.map((p) => p.id));
    return {
      items: enriched.map((p) => this.toPublic(p, backorders.get(p.id) ?? [])),
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    };
  }

  async findById(id: number): Promise<PedidoComercialPublic | null> {
    const pedido = await this.repo.findOne({
      where: { id },
      relations: { vendedor: true },
    });
    if (!pedido) return null;
    const backorders = await this.loadBackorders([pedido.id]);
    return this.toPublic(
      await this.backfillClienteCodigo(pedido),
      backorders.get(pedido.id) ?? [],
    );
  }

  async create(dto: CreatePedidoComercialDto): Promise<PedidoComercialPublic> {
    if (typeof dto.clienteNombre !== "string" || !dto.clienteNombre.trim()) {
      throw Object.assign(new Error("clienteNombre es requerido"), {
        status: 400,
      });
    }
    if (
      typeof dto.fechaPedido !== "string" ||
      !DATE_RE.test(dto.fechaPedido.trim())
    ) {
      throw Object.assign(new Error("fechaPedido inválida (YYYY-MM-DD)"), {
        status: 400,
      });
    }
    if (!Number.isInteger(dto.vendedorId) || dto.vendedorId <= 0) {
      throw Object.assign(new Error("vendedorId inválido"), { status: 400 });
    }

    let estatus = PedidoComercialEstatus.BORRADOR;
    if (dto.estatus !== undefined) {
      if (!ESTATUS.has(dto.estatus)) {
        throw Object.assign(new Error("estatus inválido"), { status: 400 });
      }
      estatus = dto.estatus;
    }

    let detalle =
      typeof dto.detalle === "string" && dto.detalle.trim()
        ? dto.detalle.trim().slice(0, DETALLE_MAX_LEN)
        : null;

    let backorders: BackorderLinea[] | null = null;
    if (detalle && validaExistencia(estatus)) {
      const validado = await this.validarExistencias(
        detalle,
        null,
        new Map(),
        null,
      );
      if (validado) {
        detalle = validado.detalle.trim()
          ? validado.detalle.slice(0, DETALLE_MAX_LEN)
          : null;
        backorders = validado.backorders;
      }
    }

    const now = wallClockToDbDate(getClientLocalWallClock());
    const clienteCodigo = await this.resolveClienteCodigo(
      dto.clienteNombre.trim(),
      dto.clienteCodigo,
    );
    const pedido = this.repo.create({
      clienteNombre: dto.clienteNombre.trim(),
      clienteCodigo,
      detalle,
      fechaPedido: dto.fechaPedido.trim(),
      estatus,
      vendedorId: dto.vendedorId,
      createdAt: now,
      updatedAt: now,
      capturadoAt: null,
      prefacturadoAt: null,
      facturadoAt: null,
      requiereRevision: false,
      modificadoEnPrefacturaAt: null,
    });
    this.applyStatusTimestamps(pedido, estatus, now);

    const saved = await this.repo.save(pedido);
    if (backorders) await this.replaceBackorders(saved.id, backorders, now);
    const full = await this.repo.findOne({
      where: { id: saved.id },
      relations: { vendedor: true },
    });
    const guardados = await this.loadBackorders([saved.id]);
    return this.toPublic(full ?? saved, guardados.get(saved.id) ?? []);
  }

  async update(
    id: number,
    dto: UpdatePedidoComercialDto,
    ctx: PedidoComercialUpdateContext = {},
  ): Promise<PedidoComercialPublic | null> {
    const pedido = await this.repo.findOne({
      where: { id },
      relations: { vendedor: true },
    });
    if (!pedido) return null;

    if (pedido.estatus === PedidoComercialEstatus.FACTURADO) {
      throw Object.assign(
        new Error("Un pedido facturado no se puede modificar"),
        { status: 400 },
      );
    }
    await this.assertNoSoloBackorder(pedido);

    const actorRol = ctx.actorRol;
    let backordersNuevos: BackorderLinea[] | null = null;
    const wasPrefactura = isPrefacturaStatus(pedido.estatus);
    const prevDetalle = pedido.detalle;

    if (dto.clienteNombre !== undefined) {
      if (typeof dto.clienteNombre !== "string" || !dto.clienteNombre.trim()) {
        throw Object.assign(new Error("clienteNombre inválido"), {
          status: 400,
        });
      }
      pedido.clienteNombre = dto.clienteNombre.trim();
    }

    if (dto.clienteCodigo !== undefined || dto.clienteNombre !== undefined) {
      pedido.clienteCodigo = await this.resolveClienteCodigo(
        pedido.clienteNombre,
        dto.clienteCodigo !== undefined
          ? dto.clienteCodigo
          : pedido.clienteCodigo,
      );
    }

    if (dto.detalle !== undefined) {
      const surtidoOnly =
        wasPrefactura &&
        (actorRol === RolUsuario.FACTURISTA ||
          (actorRol === RolUsuario.ADMIN &&
            dto.clienteNombre === undefined &&
            dto.clienteCodigo === undefined &&
            dto.fechaPedido === undefined));

      if (surtidoOnly) {
        const baseFp = detalleProductFingerprint(prevDetalle);
        const incomingFp = detalleProductFingerprint(dto.detalle);
        // Si el listado del request no coincide con el del vendedor, no
        // aplicar surtido a ciegas (eso descartaba productos nuevos en UI).
        if (baseFp !== incomingFp) {
          const stamp = wallClockToDbDate(getClientLocalWallClock());
          pedido.requiereRevision = true;
          pedido.modificadoEnPrefacturaAt = stamp;
          pedido.updatedAt = stamp;
          await this.repo.save(pedido);
          throw Object.assign(
            new Error(
              "El listado de productos cambió. Revisa el pedido, guarda surtido y vuelve a intentar.",
            ),
            { status: 409, code: "REQUIERE_REVISION" },
          );
        }
        // El pedido del vendedor manda: solo se aplica surtido
        pedido.detalle = applySurtidoOntoDetalle(prevDetalle, dto.detalle);
      } else {
        let nuevo =
          typeof dto.detalle === "string" && dto.detalle.trim()
            ? dto.detalle.trim().slice(0, DETALLE_MAX_LEN)
            : null;
        const estatusResultante = dto.estatus ?? pedido.estatus;
        if (nuevo && validaExistencia(estatusResultante)) {
          const prev = await this.loadBackorders([pedido.id]);
          const prevList = prev.get(pedido.id) ?? [];
          const prevNegadas = new Map(
            prevList.map((b) => [b.codigo.toLowerCase(), b.cantidadNegada]),
          );
          const validado = await this.validarExistencias(
            nuevo,
            prevDetalle,
            prevNegadas,
            pedido.id,
          );
          if (validado) {
            nuevo = validado.detalle.trim()
              ? validado.detalle.slice(0, DETALLE_MAX_LEN)
              : null;
            backordersNuevos = conservarBackordersAusentesDelDetalle(
              validado.backorders,
              prevList,
              nuevo,
            );
          }
        } else if (!nuevo && validaExistencia(estatusResultante)) {
          // Detalle vacío (p. ej. todo quedó en backorder): no borrar negados.
          const prev = await this.loadBackorders([pedido.id]);
          backordersNuevos = conservarBackordersAusentesDelDetalle(
            [],
            prev.get(pedido.id) ?? [],
            null,
          );
        }
        pedido.detalle = nuevo;
      }
    }

    if (dto.fechaPedido !== undefined) {
      if (
        typeof dto.fechaPedido !== "string" ||
        !DATE_RE.test(dto.fechaPedido.trim())
      ) {
        throw Object.assign(new Error("fechaPedido inválida (YYYY-MM-DD)"), {
          status: 400,
        });
      }
      pedido.fechaPedido = dto.fechaPedido.trim();
    }

    const now = wallClockToDbDate(getClientLocalWallClock());
    const detalleChanged =
      dto.detalle !== undefined && (pedido.detalle ?? null) !== (prevDetalle ?? null);

    const nextEstatus = dto.estatus !== undefined ? dto.estatus : pedido.estatus;

    // Candado estricto: el pedido del vendedor manda; hay que guardar surtido primero
    if (
      nextEstatus === PedidoComercialEstatus.FACTURADO &&
      Boolean(pedido.requiereRevision)
    ) {
      throw Object.assign(
        new Error(
          "Este pedido fue modificado por el vendedor después de prefactura. Revisa productos, guarda surtido y vuelve a facturar.",
        ),
        { status: 409, code: "REQUIERE_REVISION" },
      );
    }

    if (dto.estatus !== undefined) {
      if (!ESTATUS.has(dto.estatus)) {
        throw Object.assign(new Error("estatus inválido"), { status: 400 });
      }
      if (dto.estatus !== pedido.estatus) {
        this.applyStatusTimestamps(pedido, dto.estatus, now);
      }
      pedido.estatus = dto.estatus;
    }

    // Vendedor editó líneas estando en prefactura → marcar revisión y limpiar surtido
    if (
      wasPrefactura &&
      detalleChanged &&
      actorRol === RolUsuario.VENDEDOR
    ) {
      pedido.detalle = stripSurtidoFromDetalle(pedido.detalle);
      pedido.requiereRevision = true;
      pedido.modificadoEnPrefacturaAt = now;
    }

    // Facturista/admin: si hay modificación del vendedor, exige acuse explícito al guardar surtido
    if (
      wasPrefactura &&
      dto.detalle !== undefined &&
      (actorRol === RolUsuario.FACTURISTA ||
        (actorRol === RolUsuario.ADMIN &&
          dto.clienteNombre === undefined &&
          dto.clienteCodigo === undefined &&
          dto.fechaPedido === undefined))
    ) {
      if (Boolean(pedido.requiereRevision) && dto.ackRevision !== true) {
        throw Object.assign(
          new Error(
            "El vendedor modificó este pedido. Debes confirmar que revisaste los productos nuevos antes de guardar surtido.",
          ),
          { status: 409, code: "REQUIERE_REVISION" },
        );
      }
      pedido.requiereRevision = false;
    }

    // Al facturar se limpia el candado
    if (pedido.estatus === PedidoComercialEstatus.FACTURADO) {
      pedido.requiereRevision = false;
    }

    pedido.updatedAt = now;
    const saved = await this.repo.save(pedido);
    if (backordersNuevos) {
      await this.replaceBackorders(saved.id, backordersNuevos, now);
    }
    const guardados = await this.loadBackorders([saved.id]);
    return this.toPublic(saved, guardados.get(saved.id) ?? []);
  }


  /** Pedido sin líneas y con backorder: se conserva como historial, sin editar ni borrar. */
  private async assertNoSoloBackorder(pedido: PedidoComercial): Promise<void> {
    if (parsePedidoDetalle(pedido.detalle).lineas.length > 0) return;
    const map = await this.loadBackorders([pedido.id]);
    if ((map.get(pedido.id) ?? []).length === 0) return;
    throw Object.assign(
      new Error(
        "Este pedido quedó solo en backorder y no se puede modificar ni eliminar",
      ),
      { status: 400 },
    );
  }

  async remove(id: number): Promise<boolean> {
    const pedido = await this.repo.findOne({ where: { id } });
    if (!pedido) return false;
    if (pedido.estatus === PedidoComercialEstatus.FACTURADO) {
      throw Object.assign(
        new Error("Un pedido facturado no se puede eliminar"),
        { status: 400 },
      );
    }
    await this.assertNoSoloBackorder(pedido);
    const result = await this.repo.delete(id);
    return (result.affected ?? 0) > 0;
  }

  /**
   * Marca la primera vez que el pedido entra a cada estatus.
   * Usa reloj del device (wall clock), sin conversión de zona.
   */
  private applyStatusTimestamps(
    pedido: PedidoComercial,
    estatus: PedidoComercialEstatus,
    now: Date,
  ): void {
    if (
      estatus === PedidoComercialEstatus.CAPTURADO &&
      !pedido.capturadoAt
    ) {
      pedido.capturadoAt = now;
    }

    if (
      (estatus === PedidoComercialEstatus.PREFACTURADO ||
        estatus === PedidoComercialEstatus.EN_FACTURACION) &&
      !pedido.prefacturadoAt
    ) {
      pedido.prefacturadoAt = now;
    }

    if (
      estatus === PedidoComercialEstatus.FACTURADO &&
      !pedido.facturadoAt
    ) {
      pedido.facturadoAt = now;
    }
  }

  /**
   * Recorta el detalle a la existencia (almacén 2 de Contpaq). Si Contpaq no
   * responde no se bloquea el guardado: devuelve null y el pedido queda como llegó.
   */
  private async validarExistencias(
    detalle: string,
    prevDetalle: string | null,
    prevNegadas: ReadonlyMap<string, number>,
    pedidoId: number | null,
  ): Promise<{ detalle: string; backorders: BackorderLinea[] } | null> {
    const codigos = parsePedidoDetalle(detalle).lineas.map((l) => l.codigo);
    if (codigos.length === 0) return null;
    try {
      const raw = await this.catalogo.getExistencias(codigos);
      const apartado = await this.cantidadesApartadas(pedidoId);
      const existencias = new Map<string, number | null>();
      for (const [codigo, existencia] of raw) {
        const key = codigo.toLowerCase();
        existencias.set(
          key,
          existencia == null ? null : existencia - (apartado.get(key) ?? 0),
        );
      }
      return aplicarExistenciaADetalle(
        detalle,
        prevDetalle,
        prevNegadas,
        existencias,
      );
    } catch (error) {
      console.error(
        "No se pudo validar existencias en Contpaq; se guarda sin recortar:",
        error,
      );
      return null;
    }
  }

  /**
   * Piezas ya comprometidas en otros pedidos (capturado en adelante, sin facturar).
   * Con surtido capturado cuenta lo surtido; si no, lo pedido.
   */
  private async cantidadesApartadas(
    excluirPedidoId: number | null,
  ): Promise<Map<string, number>> {
    const qb = this.repo
      .createQueryBuilder("p")
      .select(["p.id", "p.detalle"])
      .where("p.estatus IN (:...estatus)", { estatus: ESTATUS_APARTAN });
    if (excluirPedidoId != null) {
      qb.andWhere("p.id <> :excluir", { excluir: excluirPedidoId });
    }
    const apartado = new Map<string, number>();
    for (const row of await qb.getMany()) {
      for (const l of parsePedidoDetalle(row.detalle).lineas) {
        const key = l.codigo.toLowerCase();
        apartado.set(
          key,
          (apartado.get(key) ?? 0) + (l.cantidadSurtida ?? l.cantidad),
        );
      }
    }
    return apartado;
  }

  private async replaceBackorders(
    pedidoId: number,
    items: BackorderLinea[],
    now: Date,
  ): Promise<void> {
    await AppDataSource.transaction(async (manager) => {
      const previos = await manager.find(PedidoComercialBackorder, {
        where: { pedidoId },
      });
      const clave = (codigo: string) => codigo.trim().toLowerCase();
      const porCodigo = new Map(previos.map((p) => [clave(p.codigo), p]));
      const vigentes = new Set(items.map((b) => clave(b.codigo)));

      const obsoletos = previos.filter((p) => !vigentes.has(clave(p.codigo)));
      if (obsoletos.length > 0) {
        await manager.remove(PedidoComercialBackorder, obsoletos);
      }

      for (const b of items) {
        const existente = porCodigo.get(clave(b.codigo));
        const mismaCantidad = existente?.cantidadNegada === b.cantidadNegada;
        const row =
          existente ?? manager.create(PedidoComercialBackorder, { pedidoId });
        row.codigo = b.codigo.slice(0, 40);
        row.nombre = b.nombre.slice(0, 300);
        row.cantidadSolicitada = b.cantidadSolicitada;
        row.cantidadNegada = b.cantidadNegada;
        row.existencia = b.existencia;
        if (!existente) row.createdAt = now;
        if (!mismaCantidad) {
          row.disponibleAt = null;
          row.contactadoAt = null;
        } else {
          row.disponibleAt ??= null;
          row.contactadoAt ??= null;
        }
        await manager.save(PedidoComercialBackorder, row);
      }
    });
  }

  private momento(value: Date | string | null | undefined): string | null {
    if (!value) return null;
    return value instanceof Date ? dbDateToWallClock(value) : String(value);
  }

  /**
   * Admin marca (o desmarca) que ya hay producto para avisar al cliente.
   * Si el pedido es del mismo usuario que marca (p. ej. admin que levantó el
   * pedido), se confirma solo: no hace falta el paso del vendedor.
   */
  async marcarBackorderDisponible(
    id: number,
    disponible: boolean,
    actorId: number,
  ): Promise<boolean> {
    const row = await this.backorderRepo.findOne({ where: { id } });
    if (!row) return false;
    const now = wallClockToDbDate(getClientLocalWallClock());
    if (!disponible) {
      row.disponibleAt = null;
      row.contactadoAt = null;
    } else {
      row.disponibleAt = now;
      const pedido = await this.repo.findOne({ where: { id: row.pedidoId } });
      row.contactadoAt =
        pedido != null && pedido.vendedorId === actorId ? now : null;
    }
    await this.backorderRepo.save(row);
    return true;
  }

  /** El vendedor (dueño del pedido) o el admin confirman que ya contactaron al cliente. */
  async marcarBackorderContactado(
    id: number,
    actor: { id: number; rol: string },
  ): Promise<boolean> {
    const row = await this.backorderRepo.findOne({ where: { id } });
    if (!row) return false;
    const pedido = await this.repo.findOne({ where: { id: row.pedidoId } });
    if (!pedido) return false;
    if (actor.rol !== RolUsuario.ADMIN && pedido.vendedorId !== actor.id) {
      throw Object.assign(new Error("No puedes modificar este aviso"), {
        status: 403,
      });
    }
    if (!row.disponibleAt) {
      throw Object.assign(new Error("Este faltante aún no está marcado como disponible"), {
        status: 400,
      });
    }
    row.contactadoAt = wallClockToDbDate(getClientLocalWallClock());
    await this.backorderRepo.save(row);
    return true;
  }

  /** Faltantes que el admin ya marcó como disponibles y aún no se avisan al cliente. */
  async avisosBackorder(actor: {
    id: number;
    rol: string;
  }): Promise<BackorderAviso[]> {
    const qb = this.backorderRepo
      .createQueryBuilder("b")
      .innerJoin(PedidoComercial, "p", "p.id = b.pedidoId")
      .select("b.id", "id")
      .addSelect("b.pedidoId", "pedidoId")
      .addSelect("p.clienteNombre", "clienteNombre")
      .addSelect("b.codigo", "codigo")
      .addSelect("b.nombre", "nombre")
      .addSelect("b.cantidadNegada", "cantidadNegada")
      .addSelect("b.disponibleAt", "disponibleAt")
      .where("b.disponibleAt IS NOT NULL")
      .andWhere("b.contactadoAt IS NULL")
      .orderBy("b.disponibleAt", "DESC");
    if (actor.rol !== RolUsuario.ADMIN) {
      qb.andWhere("p.vendedorId = :vid", { vid: actor.id });
    }
    const rows = (await qb.getRawMany()) as {
      id: number;
      pedidoId: number;
      clienteNombre: string;
      codigo: string;
      nombre: string;
      cantidadNegada: number | string;
      disponibleAt: Date | string;
    }[];
    return rows.map((r) => ({
      id: Number(r.id),
      pedidoId: Number(r.pedidoId),
      clienteNombre: r.clienteNombre,
      codigo: r.codigo,
      nombre: r.nombre,
      cantidadNegada: Number(r.cantidadNegada),
      disponibleAt: this.momento(r.disponibleAt) ?? "",
    }));
  }

  private async loadBackorders(
    pedidoIds: number[],
  ): Promise<Map<number, PedidoComercialBackorderPublic[]>> {
    const result = new Map<number, PedidoComercialBackorderPublic[]>();
    if (pedidoIds.length === 0) return result;
    const rows = await this.backorderRepo
      .createQueryBuilder("b")
      .where("b.pedidoId IN (:...ids)", { ids: pedidoIds })
      .orderBy("b.id", "ASC")
      .getMany();
    for (const row of rows) {
      const list = result.get(row.pedidoId) ?? [];
      list.push({
        codigo: row.codigo,
        nombre: row.nombre,
        cantidadSolicitada: row.cantidadSolicitada,
        cantidadNegada: row.cantidadNegada,
        existencia: row.existencia,
      });
      result.set(row.pedidoId, list);
    }
    return result;
  }

  /**
   * Existencia Contpaq (almacén 2) menos lo apartado en pedidos capturados/prefacturados.
   * Si se edita un pedido, pásalo en excluirPedidoId para no restarse a sí mismo.
   */
  async existenciasDisponibles(
    codigosRaw: unknown,
    excluirPedidoIdRaw: unknown = null,
  ): Promise<
    { codigo: string; existencia: number | null; apartado: number; disponible: number | null }[]
  > {
    const codigos = (
      Array.isArray(codigosRaw)
        ? codigosRaw
        : typeof codigosRaw === "string"
          ? codigosRaw.split(",")
          : []
    )
      .map((c) => String(c).trim())
      .filter(Boolean);
    if (codigos.length === 0) return [];
    const excluir =
      Number.isInteger(Number(excluirPedidoIdRaw)) && Number(excluirPedidoIdRaw) > 0
        ? Number(excluirPedidoIdRaw)
        : null;
    const raw = await this.catalogo.getExistencias(codigos);
    const apartado = await this.cantidadesApartadas(excluir);
    return [...new Set(codigos)].map((codigo) => {
      const key = codigo.toLowerCase();
      const matched = [...raw.entries()].find(
        ([c]) => c.trim().toLowerCase() === key,
      );
      const existencia = matched ? matched[1] : null;
      const apt = apartado.get(key) ?? 0;
      return {
        codigo: matched?.[0]?.trim() ?? codigo,
        existencia,
        apartado: apt,
        disponible:
          existencia == null ? null : Math.max(0, Math.floor(existencia) - apt),
      };
    });
  }

  /** Productos negados por falta de existencia, sumados entre pedidos de los últimos `dias`. */
  async resumenBackorders(diasRaw: unknown): Promise<BackorderResumen> {
    const dias = Math.min(365, Math.max(1, Math.floor(Number(diasRaw)) || 30));
    const hoy = getClientLocalWallClock().slice(0, 10);
    const limite = new Date(`${hoy}T00:00:00Z`);
    limite.setUTCDate(limite.getUTCDate() - dias);
    const desde = limite.toISOString().slice(0, 10);

    const rows = (await this.backorderRepo
      .createQueryBuilder("b")
      .innerJoin(PedidoComercial, "p", "p.id = b.pedidoId")
      .select("b.id", "id")
      .addSelect("b.disponibleAt", "disponibleAt")
      .addSelect("b.contactadoAt", "contactadoAt")
      .addSelect("b.codigo", "codigo")
      .addSelect("b.nombre", "nombre")
      .addSelect("b.cantidadNegada", "cantidadNegada")
      .addSelect("b.pedidoId", "pedidoId")
      .addSelect("p.vendedorId", "vendedorId")
      .addSelect("p.clienteNombre", "clienteNombre")
      .addSelect("p.fechaPedido", "fechaPedido")
      .where("p.fechaPedido >= :desde", { desde })
      .orderBy("p.fechaPedido", "DESC")
      .addOrderBy("b.id", "DESC")
      .getRawMany()) as {
      id: number;
      codigo: string;
      nombre: string;
      cantidadNegada: number | string;
      pedidoId: number;
      vendedorId: number;
      clienteNombre: string;
      fechaPedido: string;
      disponibleAt: Date | string | null;
      contactadoAt: Date | string | null;
    }[];

    let existencias = new Map<string, number | null>();
    let apartado = new Map<string, number>();
    try {
      existencias = await this.catalogo.getExistencias(rows.map((r) => r.codigo));
      apartado = await this.cantidadesApartadas(null);
    } catch (error) {
      console.error("No se pudo consultar existencias para el resumen:", error);
    }

    const disponiblePorCodigo = new Map<string, number | null>();
    for (const [codigo, existencia] of existencias) {
      disponiblePorCodigo.set(
        codigo.trim().toLowerCase(),
        existencia == null
          ? null
          : Math.max(
              0,
              Math.floor(existencia) - (apartado.get(codigo.trim().toLowerCase()) ?? 0),
            ),
      );
    }

    // Reparte lo disponible entre los faltantes pendientes, del más antiguo al más nuevo.
    const restante = new Map(disponiblePorCodigo);
    const alcanza = new Set<number>();
    const pendientes = rows
      .filter((r) => !r.contactadoAt)
      .sort(
        (x, y) =>
          String(x.fechaPedido).localeCompare(String(y.fechaPedido)) ||
          Number(x.id) - Number(y.id),
      );
    for (const r of pendientes) {
      const key = r.codigo.trim().toLowerCase();
      const libre = restante.get(key);
      const negada = Number(r.cantidadNegada);
      if (libre != null && libre >= negada) {
        alcanza.add(Number(r.id));
        restante.set(key, libre - negada);
      }
    }

    return {
      dias,
      desde,
      items: rows.map((r) => ({
        id: Number(r.id),
        disponibleAt: this.momento(r.disponibleAt),
        contactadoAt: this.momento(r.contactadoAt),
        pedidoId: Number(r.pedidoId),
        vendedorId: Number(r.vendedorId),
        clienteNombre: r.clienteNombre,
        codigo: r.codigo,
        nombre: r.nombre,
        cantidadNegada: Number(r.cantidadNegada),
        fechaPedido: r.fechaPedido,
        existenciaActual: disponiblePorCodigo.get(r.codigo.trim().toLowerCase()) ?? null,
        alcanza: alcanza.has(Number(r.id)),
      })),
    };
  }

  private toPublic(
    pedido: PedidoComercial,
    backorders: PedidoComercialBackorderPublic[] = [],
  ): PedidoComercialPublic {
    return {
      backorders,
      id: pedido.id,
      clienteNombre: pedido.clienteNombre,
      clienteCodigo: pedido.clienteCodigo?.trim() || null,
      detalle: pedido.detalle,
      fechaPedido: pedido.fechaPedido,
      estatus: pedido.estatus,
      vendedorId: pedido.vendedorId,
      vendedorNombre: pedido.vendedor?.nombre ?? null,
      createdAt: dbDateToWallClock(pedido.createdAt),
      updatedAt: dbDateToWallClock(pedido.updatedAt),
      capturadoAt: pedido.capturadoAt
        ? dbDateToWallClock(pedido.capturadoAt)
        : null,
      prefacturadoAt: pedido.prefacturadoAt
        ? dbDateToWallClock(pedido.prefacturadoAt)
        : null,
      facturadoAt: pedido.facturadoAt
        ? dbDateToWallClock(pedido.facturadoAt)
        : null,
      requiereRevision: Boolean(pedido.requiereRevision),
      modificadoEnPrefacturaAt: pedido.modificadoEnPrefacturaAt
        ? dbDateToWallClock(pedido.modificadoEnPrefacturaAt)
        : null,
    };
  }
}
