import type { EntityManager, SelectQueryBuilder } from "typeorm";
import { AppDataSource } from "../config/database.js";
import { RolUsuario } from "../constants/rol.enum.js";
import { Cotizacion } from "../entities/cotizacion.entity.js";
import { CotizacionLinea } from "../entities/cotizacion-linea.entity.js";
import { Usuario } from "../entities/usuario.entity.js";
import type {
  CotizacionActor,
  CotizacionListItemPublic,
  CotizacionListQuery,
  CotizacionListResult,
  CotizacionPublic,
  CotizacionResumenPublic,
  SaveCotizacionDto,
  TasaIvaCotizacion,
} from "../interfaces/cotizacion.interface.js";
import { getClientLocalWallClock } from "../utils/client-time-context.js";
import { dbDateToWallClock } from "../utils/local-datetime.js";
import { CatalogoService } from "./catalogo.service.js";

type HttpError = Error & { status?: number };

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MAX_LINEAS = 200;

function httpError(message: string, status: number): HttpError {
  return Object.assign(new Error(message), { status });
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function addDays(day: string, days: number): string {
  const match = DATE_RE.exec(day);
  if (!match) return day;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  date.setDate(date.getDate() + days);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function formatFolio(year: number, seq: number): string {
  return `COT-${year}-${String(seq).padStart(4, "0")}`;
}

type LineaNormalizada = {
  codigo: string;
  descripcion: string;
  unidad: string;
  cantidad: number;
  precioUnitario: number;
  tasaIva: TasaIvaCotizacion;
  importe: number;
};

type Totales = {
  subtotal: number;
  importeTasa16: number;
  importeTasa0: number;
  iva16: number;
  total: number;
};

function calcTotales(lineas: readonly LineaNormalizada[]): Totales {
  let importeTasa16 = 0;
  let importeTasa0 = 0;
  for (const linea of lineas) {
    if (linea.tasaIva === 16) importeTasa16 += linea.importe;
    else importeTasa0 += linea.importe;
  }
  importeTasa16 = round2(importeTasa16);
  importeTasa0 = round2(importeTasa0);
  const subtotal = round2(importeTasa16 + importeTasa0);
  const iva16 = round2(importeTasa16 * 0.16);
  return { subtotal, importeTasa16, importeTasa0, iva16, total: round2(subtotal + iva16) };
}

function normalizeLineas(raw: unknown): LineaNormalizada[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw httpError("Agrega al menos una partida", 400);
  }
  if (raw.length > MAX_LINEAS) {
    throw httpError(`Máximo ${MAX_LINEAS} partidas por cotización`, 400);
  }
  return raw.map((item, index) => {
    const n = index + 1;
    const l = (item ?? {}) as Record<string, unknown>;
    const codigo = text(l.codigo, 40);
    const descripcion = text(l.descripcion, 300);
    if (!codigo || !descripcion) {
      throw httpError(`Partida ${n}: código y descripción son requeridos`, 400);
    }
    const cantidad = round2(Number(l.cantidad));
    if (!Number.isFinite(cantidad) || cantidad <= 0 || cantidad > 1_000_000) {
      throw httpError(`Partida ${n}: cantidad inválida`, 400);
    }
    const precioUnitario = round2(Number(l.precioUnitario));
    if (!Number.isFinite(precioUnitario) || precioUnitario <= 0 || precioUnitario > 1_000_000_000) {
      throw httpError(`Partida ${n}: precio unitario inválido`, 400);
    }
    const tasa = Number(l.tasaIva);
    if (tasa !== 16 && tasa !== 0) {
      throw httpError(`Partida ${n}: la tasa de IVA debe ser 16 o 0`, 400);
    }
    return {
      codigo,
      descripcion,
      unidad: text(l.unidad, 20),
      cantidad,
      precioUnitario,
      tasaIva: tasa,
      importe: round2(cantidad * precioUnitario),
    };
  });
}

export class CotizacionService {
  private readonly repo = AppDataSource.getRepository(Cotizacion);
  private readonly catalogo = new CatalogoService();

  async findAll(
    actor: CotizacionActor,
    query: CotizacionListQuery = {},
  ): Promise<CotizacionListResult> {
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
    const q = typeof query.q === "string" ? query.q.trim().toLowerCase() : "";
    const today = getClientLocalWallClock().slice(0, 10);

    const vendedorId =
      actor.rol === RolUsuario.VENDEDOR
        ? actor.id
        : Number.isInteger(query.vendedorId) && (query.vendedorId ?? 0) > 0
          ? query.vendedorId
          : undefined;

    const applyFilters = (qb: SelectQueryBuilder<Cotizacion>) => {
      if (vendedorId) qb.andWhere("c.vendedorId = :vendedorId", { vendedorId });
      if (query.vigencia === "vigente") {
        qb.andWhere("c.validaHasta >= :today", { today });
      } else if (query.vigencia === "vencida") {
        qb.andWhere("c.validaHasta < :today", { today });
      }
      if (q) {
        qb.andWhere(
          "(LOWER(c.folio) LIKE :q OR LOWER(c.clienteRazonSocial) LIKE :q OR LOWER(c.clienteCodigo) LIKE :q OR LOWER(c.clienteRfc) LIKE :q)",
          { q: `%${q}%` },
        );
      }
    };

    const countQb = this.repo.createQueryBuilder("c");
    applyFilters(countQb);
    const total = await countQb.getCount();

    const qb = this.repo
      .createQueryBuilder("c")
      .leftJoinAndSelect("c.vendedor", "vendedor")
      .orderBy("c.id", "DESC")
      .skip((page - 1) * pageSize)
      .take(pageSize);
    applyFilters(qb);

    const rows = await qb.getMany();
    const conteos = await this.contarPartidas(rows.map((c) => c.id));
    return {
      items: rows.map(
        (c): CotizacionListItemPublic => ({
          ...this.toResumen(c),
          partidas: conteos.get(c.id) ?? 0,
        }),
      ),
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    };
  }

  private async contarPartidas(ids: number[]): Promise<Map<number, number>> {
    if (ids.length === 0) return new Map();
    const rows = await AppDataSource.getRepository(CotizacionLinea)
      .createQueryBuilder("l")
      .select("l.cotizacionId", "id")
      .addSelect("COUNT(*)", "n")
      .where("l.cotizacionId IN (:...ids)", { ids })
      .groupBy("l.cotizacionId")
      .getRawMany<{ id: number; n: number }>();
    return new Map(rows.map((r) => [Number(r.id), Number(r.n)]));
  }

  async findById(actor: CotizacionActor, id: number): Promise<CotizacionPublic | null> {
    const cotizacion = await this.loadFor(actor, id);
    return cotizacion ? this.toPublic(cotizacion) : null;
  }

  async create(actor: CotizacionActor, dto: SaveCotizacionDto): Promise<CotizacionPublic> {
    const data = await this.parse(dto);
    const usuario = await AppDataSource.getRepository(Usuario).findOne({
      where: { id: actor.id },
    });
    if (!usuario) throw httpError("Usuario no encontrado", 401);

    const cliente = await this.resolveCliente(actor, data.clienteCodigo);
    const lineas = normalizeLineas(dto.lineas);
    const totales = calcTotales(lineas);
    const year = Number(data.fecha.slice(0, 4));

    const savedId = await AppDataSource.transaction(async (em) => {
      const folio = formatFolio(year, await this.nextSeq(em, year));
      const cotizacion = em.create(Cotizacion, {
        folio,
        fecha: data.fecha,
        vigenciaDias: data.vigenciaDias,
        validaHasta: addDays(data.fecha, data.vigenciaDias),
        ...this.clienteColumns(data, cliente),
        ...this.textColumns(data),
        elaboro: usuario.nombre.slice(0, 120),
        ...totales,
        vendedorId: actor.id,
      });
      const saved = await em.save(cotizacion);
      await em.save(CotizacionLinea, this.toLineaEntities(saved.id, lineas, em));
      return saved.id;
    });

    const created = await this.loadFor(actor, savedId);
    if (!created) throw httpError("No se pudo crear la cotización", 500);
    return this.toPublic(created);
  }

  async update(
    actor: CotizacionActor,
    id: number,
    dto: SaveCotizacionDto,
  ): Promise<CotizacionPublic | null> {
    const current = await this.loadFor(actor, id);
    if (!current) return null;

    const data = await this.parse(dto);
    const lineas = normalizeLineas(dto.lineas);
    const totales = calcTotales(lineas);

    const clienteCambio = data.clienteCodigo !== current.clienteCodigo;
    const cliente = clienteCambio
      ? await this.resolveCliente(actor, data.clienteCodigo)
      : {
          razonSocial: current.clienteRazonSocial,
          rfc: current.clienteRfc,
          clasificacion: current.clienteClasificacion,
        };

    await AppDataSource.transaction(async (em) => {
      await em.update(Cotizacion, id, {
        fecha: data.fecha,
        vigenciaDias: data.vigenciaDias,
        validaHasta: addDays(data.fecha, data.vigenciaDias),
        ...this.clienteColumns(data, cliente),
        ...this.textColumns(data),
        ...totales,
        updatedAt: new Date(),
      });
      await em.delete(CotizacionLinea, { cotizacionId: id });
      await em.save(CotizacionLinea, this.toLineaEntities(id, lineas, em));
    });

    const updated = await this.loadFor(actor, id);
    return updated ? this.toPublic(updated) : null;
  }

  async remove(actor: CotizacionActor, id: number): Promise<boolean> {
    const current = await this.loadFor(actor, id);
    if (!current) return false;
    await this.repo.delete(id);
    return true;
  }

  /** Cotización con líneas; null si no existe o el vendedor no es el dueño. */
  private async loadFor(actor: CotizacionActor, id: number): Promise<Cotizacion | null> {
    const cotizacion = await this.repo.findOne({
      where: { id },
      relations: { vendedor: true, lineas: true },
      order: { lineas: { orden: "ASC" } },
    });
    if (!cotizacion) return null;
    if (actor.rol === RolUsuario.VENDEDOR && cotizacion.vendedorId !== actor.id) {
      return null;
    }
    return cotizacion;
  }

  private async parse(dto: SaveCotizacionDto) {
    const body = (dto ?? {}) as Partial<SaveCotizacionDto>;
    const fecha = text(body.fecha, 10);
    if (!DATE_RE.test(fecha) || Number.isNaN(Date.parse(fecha))) {
      throw httpError("fecha inválida (YYYY-MM-DD)", 400);
    }
    const vigenciaDias = Number(body.vigenciaDias);
    if (!Number.isInteger(vigenciaDias) || vigenciaDias < 1 || vigenciaDias > 365) {
      throw httpError("vigenciaDias debe ser un entero de 1 a 365", 400);
    }
    const c = (body.cliente ?? {}) as Partial<SaveCotizacionDto["cliente"]>;
    const clienteCodigo = text(c.codigo, 40);
    if (!clienteCodigo) throw httpError("Selecciona un cliente del catálogo", 400);

    const moneda = text(body.moneda, 3).toUpperCase() || "MXN";
    if (!/^[A-Z]{3}$/.test(moneda)) throw httpError("moneda inválida", 400);

    return {
      fecha,
      vigenciaDias,
      clienteCodigo,
      direccion: text(c.direccion, 300),
      ciudad: text(c.ciudad, 80),
      estado: text(c.estado, 80),
      telefono: text(c.telefono, 40),
      correo: text(c.correo, 120),
      atencionA: text(body.atencionA, 120),
      atencionContacto: text(body.atencionContacto, 160),
      lugarEntrega: text(body.lugarEntrega, 300),
      zonaVendedor: text(body.zonaVendedor, 160),
      moneda,
      condicionesPago: text(body.condicionesPago, 120),
      tiempoEntrega: text(body.tiempoEntrega, 120),
      observaciones: text(body.observaciones, 1000),
    };
  }

  /**
   * Valida el cliente en Contpaq (un vendedor solo puede cotizar a clientes de su
   * agente) y toma de ahí razón social, RFC y clasificación.
   */
  private async resolveCliente(actor: CotizacionActor, codigo: string) {
    let agenteId: number | undefined;
    if (actor.rol === RolUsuario.VENDEDOR) {
      const usuario = await AppDataSource.getRepository(Usuario).findOne({
        where: { id: actor.id },
      });
      const linked = usuario?.agenteContpaqId ?? 0;
      if (linked <= 0) {
        throw httpError(
          "Tu usuario vendedor no tiene agente Contpaq vinculado. Pide a un admin que lo configure.",
          400,
        );
      }
      agenteId = linked;
    }
    const cliente = await this.catalogo.getClienteDetalle(codigo, agenteId);
    if (!cliente) throw httpError("Cliente no encontrado en el catálogo", 400);
    return {
      razonSocial: cliente.nombre,
      rfc: cliente.rfc,
      clasificacion: cliente.clasificacion,
    };
  }

  /** Siguiente consecutivo del año; el UPDLOCK serializa creaciones concurrentes. */
  private async nextSeq(em: EntityManager, year: number): Promise<number> {
    await em.query(
      `IF NOT EXISTS (SELECT 1 FROM dbo.cotizacion_folios WITH (UPDLOCK, HOLDLOCK) WHERE anio = @0)
         INSERT INTO dbo.cotizacion_folios (anio, ultimo) VALUES (@0, 0)`,
      [year],
    );
    await em.query(
      `UPDATE dbo.cotizacion_folios SET ultimo = ultimo + 1 WHERE anio = @0`,
      [year],
    );
    const rows = (await em.query(
      `SELECT ultimo FROM dbo.cotizacion_folios WHERE anio = @0`,
      [year],
    )) as Array<{ ultimo: number }>;
    const ultimo = Number(rows[0]?.ultimo);
    if (!Number.isInteger(ultimo) || ultimo <= 0) {
      throw httpError("No se pudo asignar el folio", 500);
    }
    return ultimo;
  }

  private clienteColumns(
    data: Awaited<ReturnType<CotizacionService["parse"]>>,
    cliente: { razonSocial: string; rfc: string; clasificacion: string },
  ) {
    return {
      clienteCodigo: data.clienteCodigo,
      clienteRazonSocial: cliente.razonSocial.slice(0, 160),
      clienteRfc: cliente.rfc.slice(0, 20),
      clienteClasificacion: cliente.clasificacion.slice(0, 80),
      clienteDireccion: data.direccion,
      clienteCiudad: data.ciudad,
      clienteEstado: data.estado,
      clienteTelefono: data.telefono,
      clienteCorreo: data.correo,
    };
  }

  private textColumns(data: Awaited<ReturnType<CotizacionService["parse"]>>) {
    return {
      atencionA: data.atencionA,
      atencionContacto: data.atencionContacto,
      lugarEntrega: data.lugarEntrega,
      zonaVendedor: data.zonaVendedor,
      moneda: data.moneda,
      condicionesPago: data.condicionesPago,
      tiempoEntrega: data.tiempoEntrega,
      observaciones: data.observaciones,
    };
  }

  private toLineaEntities(
    cotizacionId: number,
    lineas: readonly LineaNormalizada[],
    em: EntityManager,
  ): CotizacionLinea[] {
    return lineas.map((l, index) =>
      em.create(CotizacionLinea, { ...l, cotizacionId, orden: index + 1 }),
    );
  }

  private toResumen(c: Cotizacion): CotizacionResumenPublic {
    return {
      id: c.id,
      folio: c.folio,
      fecha: c.fecha,
      vigenciaDias: c.vigenciaDias,
      validaHasta: c.validaHasta,
      cliente: {
        codigo: c.clienteCodigo,
        razonSocial: c.clienteRazonSocial,
        rfc: c.clienteRfc,
        clasificacion: c.clienteClasificacion,
        direccion: c.clienteDireccion,
        telefono: c.clienteTelefono,
        correo: c.clienteCorreo,
        ciudad: c.clienteCiudad,
        estado: c.clienteEstado,
      },
      atencionA: c.atencionA,
      atencionContacto: c.atencionContacto,
      lugarEntrega: c.lugarEntrega,
      zonaVendedor: c.zonaVendedor,
      moneda: c.moneda,
      condicionesPago: c.condicionesPago,
      tiempoEntrega: c.tiempoEntrega,
      elaboro: c.elaboro,
      observaciones: c.observaciones,
      subtotal: c.subtotal,
      importeTasa16: c.importeTasa16,
      importeTasa0: c.importeTasa0,
      iva16: c.iva16,
      total: c.total,
      vendedorId: c.vendedorId,
      vendedorNombre: c.vendedor?.nombre ?? null,
      createdAt: dbDateToWallClock(c.createdAt),
      updatedAt: dbDateToWallClock(c.updatedAt),
    };
  }

  private toPublic(c: Cotizacion): CotizacionPublic {
    return {
      ...this.toResumen(c),
      lineas: (c.lineas ?? []).map((l) => ({
        codigo: l.codigo,
        descripcion: l.descripcion,
        unidad: l.unidad,
        cantidad: l.cantidad,
        precioUnitario: l.precioUnitario,
        tasaIva: l.tasaIva === 0 ? 0 : 16,
      })),
    };
  }
}
