import { CatalogDataSource } from "../config/database.js";
import type {
  FacturaDocumento,
  FacturaPartida,
} from "../interfaces/factura.interface.js";

export type CatalogItem = {
  codigo: string;
  nombre: string;
};

export type CatalogAgente = {
  id: number;
  codigo: string;
  nombre: string;
  /** Clasificación 1 del agente en Contpaq (zona de venta). */
  zona: string;
};

export type CatalogClienteDetalle = {
  codigo: string;
  nombre: string;
  rfc: string;
  /** Clasificación 1 del cliente (CIDVALORCLASIFCLIENTE1). */
  clasificacion: string;
  /** Domicilio fiscal (admDomicilios, CTIPODIRECCION = 0). */
  direccion: {
    calle: string;
    numeroExterior: string;
    numeroInterior: string;
    colonia: string;
    codigoPostal: string;
    municipio: string;
    ciudad: string;
    estado: string;
    pais: string;
    texto: string;
  };
  telefono: string;
  correo: string;
  /** Clave SAT de la moneda (MXN, USD…); vacío si no está definida. */
  moneda: string;
  diasCredito: number;
  /** Lista de precios del cliente (1–10). */
  listaPrecio: number;
  agente: {
    id: number | null;
    codigo: string;
    nombre: string;
    zona: string;
  };
};

export type CatalogProductoDetalle = {
  codigo: string;
  nombre: string;
  descripcion: string;
  /** Unidad de venta (o base si no hay de venta): abreviatura o nombre. */
  unidad: string;
  /** Clasificación 1 del producto (marca / línea). */
  marcaLinea: string;
  claveSat: string;
  /**
   * Tasa de IVA en porcentaje, tal cual CIMPUESTO1 (16, 0…).
   * No se interpreta: la UI decide qué tasas admite.
   */
  tasaIva: number;
  /**
   * Precio de la lista `listaPrecio` (CPRECIO1..10), sin transformar.
   * Pendiente confirmar si Contpaq lo guarda con o sin IVA.
   * null si la lista no tiene precio (> 0) para el producto.
   */
  precio: number | null;
  listaPrecio: number;
  /**
   * Existencia actual del almacén 2 (código Contpaq "2") en el ejercicio vigente.
   * null si el producto no controla existencias.
   */
  existencia: number | null;
};

function clampLimit(limit: number): number {
  return Math.min(Math.max(Number(limit) || 8, 1), 50);
}

/**
 * Existencia actual (almacén Contpaq "2", ejercicio vigente) del producto con
 * alias `p`. NULL si el producto no controla existencias.
 */
const EXISTENCIA_SQL = `CASE WHEN (p.CCONTROLEXISTENCIA & 1) = 1 THEN ISNULL((
          SELECT SUM(
            e.CENTRADASINICIALES - e.CSALIDASINICIALES
            + e.CENTRADASPERIODO1 + e.CENTRADASPERIODO2 + e.CENTRADASPERIODO3
            + e.CENTRADASPERIODO4 + e.CENTRADASPERIODO5 + e.CENTRADASPERIODO6
            + e.CENTRADASPERIODO7 + e.CENTRADASPERIODO8 + e.CENTRADASPERIODO9
            + e.CENTRADASPERIODO10 + e.CENTRADASPERIODO11 + e.CENTRADASPERIODO12
            - e.CSALIDASPERIODO1 - e.CSALIDASPERIODO2 - e.CSALIDASPERIODO3
            - e.CSALIDASPERIODO4 - e.CSALIDASPERIODO5 - e.CSALIDASPERIODO6
            - e.CSALIDASPERIODO7 - e.CSALIDASPERIODO8 - e.CSALIDASPERIODO9
            - e.CSALIDASPERIODO10 - e.CSALIDASPERIODO11 - e.CSALIDASPERIODO12)
          FROM dbo.admExistenciaCosto AS e
          INNER JOIN dbo.admAlmacenes AS al ON al.CIDALMACEN = e.CIDALMACEN
          WHERE e.CIDPRODUCTO = p.CIDPRODUCTO
            AND e.CTIPOEXISTENCIA = 1
            AND e.CIDEJERCICIO = ISNULL(
              (SELECT TOP 1 CIDEJERCICIO FROM dbo.admEjercicios WHERE CEJERCICIO = YEAR(GETDATE())),
              (SELECT MAX(CIDEJERCICIO) FROM dbo.admEjercicios))
            AND LTRIM(RTRIM(al.CCODIGOALMACEN)) = '2'
        ), 0) END`;

export class CatalogoService {
  private ensureReady(): void {
    if (!CatalogDataSource?.isInitialized) {
      const err = new Error("Catálogo no disponible (BD PROMAC no conectada)") as Error & {
        status?: number;
      };
      err.status = 503;
      throw err;
    }
  }

  /**
   * Clientes activos Contpaq (admClientes).
   * Solo CTIPOCLIENTE = 1 (cliente); 2 = cliente/proveedor, 3 = proveedor.
   * Opcional: filtrar por CIDAGENTEVENTA (admAgentes).
   */
  async searchClientes(
    q = "",
    limit = 8,
    agenteId?: number,
  ): Promise<CatalogItem[]> {
    this.ensureReady();
    const take = clampLimit(limit);
    const term = q.trim();
    const params: unknown[] = [take];
    const filters = [
      "CESTATUS = 1",
      "CTIPOCLIENTE = 1",
      "LTRIM(RTRIM(CCODIGOCLIENTE)) NOT LIKE '(Ninguno)%'",
    ];

    if (Number.isInteger(agenteId) && (agenteId as number) > 0) {
      filters.push(`CIDAGENTEVENTA = @${params.length}`);
      params.push(agenteId);
    }

    if (term) {
      filters.push(
        `(LTRIM(RTRIM(CCODIGOCLIENTE)) LIKE @${params.length} OR LTRIM(RTRIM(CRAZONSOCIAL)) LIKE @${params.length})`,
      );
      params.push(`%${term}%`);
    }

    const sql = `
      SELECT TOP (@0)
        LTRIM(RTRIM(CCODIGOCLIENTE)) AS codigo,
        LTRIM(RTRIM(CRAZONSOCIAL)) AS nombre
      FROM dbo.admClientes
      WHERE ${filters.join(" AND ")}
      ORDER BY CRAZONSOCIAL
    `;

    return this.mapItems(await CatalogDataSource!.query(sql, params));
  }

  /** Productos activos Contpaq (admProductos). */
  async searchProductos(q = "", limit = 8): Promise<CatalogItem[]> {
    this.ensureReady();
    const take = clampLimit(limit);
    const term = q.trim();
    const params: unknown[] = [take];
    const filters = [
      "CSTATUSPRODUCTO = 1",
      "LTRIM(RTRIM(CCODIGOPRODUCTO)) NOT LIKE '(Ninguno)%'",
    ];

    if (term) {
      filters.push(
        `(LTRIM(RTRIM(CCODIGOPRODUCTO)) LIKE @${params.length} OR LTRIM(RTRIM(CNOMBREPRODUCTO)) LIKE @${params.length} OR LTRIM(RTRIM(ISNULL(CCODALTERN, ''))) LIKE @${params.length})`,
      );
      params.push(`%${term}%`);
    }

    const sql = `
      SELECT TOP (@0)
        LTRIM(RTRIM(CCODIGOPRODUCTO)) AS codigo,
        LTRIM(RTRIM(CNOMBREPRODUCTO)) AS nombre
      FROM dbo.admProductos
      WHERE ${filters.join(" AND ")}
      ORDER BY CNOMBREPRODUCTO
    `;

    return this.mapItems(await CatalogDataSource!.query(sql, params));
  }

  /**
   * Ficha de un cliente activo Contpaq (mismos filtros que searchClientes).
   * `agenteId` restringe a los clientes de ese agente de venta (vendedores).
   */
  async getClienteDetalle(
    codigo: string,
    agenteId?: number,
  ): Promise<CatalogClienteDetalle | null> {
    this.ensureReady();
    const code = codigo.trim();
    if (!code) return null;

    const params: unknown[] = [code];
    const filters = [
      "c.CESTATUS = 1",
      "c.CTIPOCLIENTE = 1",
      "LTRIM(RTRIM(c.CCODIGOCLIENTE)) = @0",
    ];
    if (Number.isInteger(agenteId) && (agenteId as number) > 0) {
      filters.push(`c.CIDAGENTEVENTA = @${params.length}`);
      params.push(agenteId);
    }

    const rows = (await CatalogDataSource!.query(
      `
      SELECT TOP 1
        LTRIM(RTRIM(c.CCODIGOCLIENTE)) AS codigo,
        LTRIM(RTRIM(c.CRAZONSOCIAL)) AS nombre,
        LTRIM(RTRIM(c.CRFC)) AS rfc,
        LTRIM(RTRIM(cl.CVALORCLASIFICACION)) AS clasificacion,
        LTRIM(RTRIM(d.CNOMBRECALLE)) AS calle,
        LTRIM(RTRIM(d.CNUMEROEXTERIOR)) AS numeroExterior,
        LTRIM(RTRIM(d.CNUMEROINTERIOR)) AS numeroInterior,
        LTRIM(RTRIM(d.CCOLONIA)) AS colonia,
        LTRIM(RTRIM(d.CCODIGOPOSTAL)) AS codigoPostal,
        LTRIM(RTRIM(d.CMUNICIPIO)) AS municipio,
        LTRIM(RTRIM(d.CCIUDAD)) AS ciudad,
        LTRIM(RTRIM(d.CESTADO)) AS estado,
        LTRIM(RTRIM(d.CPAIS)) AS pais,
        LTRIM(RTRIM(d.CTELEFONO1)) AS telefono,
        LTRIM(RTRIM(c.CEMAIL1)) AS correoCliente,
        LTRIM(RTRIM(d.CEMAIL)) AS correoDomicilio,
        LTRIM(RTRIM(m.CCLAVESAT)) AS moneda,
        c.CDIASCREDITOCLIENTE AS diasCredito,
        c.CLISTAPRECIOCLIENTE AS listaPrecio,
        a.CIDAGENTE AS agenteId,
        LTRIM(RTRIM(a.CCODIGOAGENTE)) AS agenteCodigo,
        LTRIM(RTRIM(a.CNOMBREAGENTE)) AS agenteNombre,
        LTRIM(RTRIM(z.CVALORCLASIFICACION)) AS agenteZona
      FROM dbo.admClientes AS c
      OUTER APPLY (
        SELECT TOP 1 *
        FROM dbo.admDomicilios AS dd
        WHERE dd.CIDCATALOGO = c.CIDCLIENTEPROVEEDOR
          AND dd.CTIPOCATALOGO = 1
        ORDER BY dd.CTIPODIRECCION, dd.CIDDIRECCION
      ) AS d
      LEFT JOIN dbo.admClasificacionesValores AS cl
        ON cl.CIDVALORCLASIFICACION = c.CIDVALORCLASIFCLIENTE1
        AND c.CIDVALORCLASIFCLIENTE1 > 0
      LEFT JOIN dbo.admMonedas AS m
        ON m.CIDMONEDA = c.CIDMONEDA
      LEFT JOIN dbo.admAgentes AS a
        ON a.CIDAGENTE = c.CIDAGENTEVENTA
        AND c.CIDAGENTEVENTA > 0
      LEFT JOIN dbo.admClasificacionesValores AS z
        ON z.CIDVALORCLASIFICACION = a.CIDVALORCLASIFICACION1
        AND a.CIDVALORCLASIFICACION1 > 0
      WHERE ${filters.join(" AND ")}
      `,
      params,
    )) as ClienteDetalleRow[];

    const row = rows[0];
    if (!row) return null;

    const calle = text(row.calle);
    const numeroExterior = text(row.numeroExterior);
    const numeroInterior = text(row.numeroInterior);
    const colonia = text(row.colonia);
    const codigoPostal = text(row.codigoPostal);
    const municipio = text(row.municipio);
    const ciudad = text(row.ciudad);
    const estado = text(row.estado);

    const calleNumero = [
      calle,
      numeroExterior ? `No. ${numeroExterior}` : "",
      numeroInterior ? `Int. ${numeroInterior}` : "",
    ]
      .filter(Boolean)
      .join(" ");
    const texto = [
      calleNumero,
      colonia ? `Col. ${colonia}` : "",
      codigoPostal ? `C.P. ${codigoPostal}` : "",
    ]
      .filter(Boolean)
      .join(", ");

    const lista = Number(row.listaPrecio);
    const agenteIdRow = Number(row.agenteId);

    return {
      codigo: text(row.codigo),
      nombre: text(row.nombre),
      rfc: text(row.rfc),
      clasificacion: text(row.clasificacion),
      direccion: {
        calle,
        numeroExterior,
        numeroInterior,
        colonia,
        codigoPostal,
        municipio,
        ciudad,
        estado,
        pais: text(row.pais),
        texto,
      },
      telefono: text(row.telefono),
      correo: text(row.correoCliente) || text(row.correoDomicilio),
      moneda: text(row.moneda),
      diasCredito: Math.max(0, Math.round(Number(row.diasCredito) || 0)),
      listaPrecio: Number.isInteger(lista) && lista >= 1 && lista <= 10 ? lista : 1,
      agente: {
        id: Number.isInteger(agenteIdRow) && agenteIdRow > 0 ? agenteIdRow : null,
        codigo: text(row.agenteCodigo),
        nombre: text(row.agenteNombre),
        zona: text(row.agenteZona),
      },
    };
  }

  /**
   * Existencia (almacén 2) de varios productos por código. El valor es null si
   * el producto no controla existencias; los códigos que no existen en Contpaq
   * no aparecen en el resultado.
   */
  async getExistencias(codigos: string[]): Promise<Map<string, number | null>> {
    this.ensureReady();
    const unique = [...new Set(codigos.map((c) => c.trim()).filter(Boolean))];
    const result = new Map<string, number | null>();
    for (let i = 0; i < unique.length; i += 200) {
      const chunk = unique.slice(i, i + 200);
      const placeholders = chunk.map((_, idx) => `@${idx}`).join(", ");
      const rows = (await CatalogDataSource!.query(
        `
        SELECT
          LTRIM(RTRIM(p.CCODIGOPRODUCTO)) AS codigo,
          ${EXISTENCIA_SQL} AS existencia
        FROM dbo.admProductos AS p
        WHERE p.CSTATUSPRODUCTO = 1
          AND LTRIM(RTRIM(p.CCODIGOPRODUCTO)) IN (${placeholders})
        `,
        chunk,
      )) as { codigo: string; existencia: number | string | null }[];
      for (const row of rows) {
        result.set(
          text(row.codigo),
          row.existencia == null ? null : Number(row.existencia),
        );
      }
    }
    return result;
  }

  /**
   * Ficha de un producto activo Contpaq con el precio de la lista indicada
   * (1–10). Sin transformar: no se asume si incluye IVA.
   */
  async getProductoDetalle(
    codigo: string,
    listaPrecio = 1,
  ): Promise<CatalogProductoDetalle | null> {
    this.ensureReady();
    const code = codigo.trim();
    if (!code) return null;
    const lista =
      Number.isInteger(listaPrecio) && listaPrecio >= 1 && listaPrecio <= 10
        ? listaPrecio
        : 1;

    const rows = (await CatalogDataSource!.query(
      `
      SELECT TOP 1
        LTRIM(RTRIM(p.CCODIGOPRODUCTO)) AS codigo,
        LTRIM(RTRIM(p.CNOMBREPRODUCTO)) AS nombre,
        LTRIM(RTRIM(CAST(p.CDESCRIPCIONPRODUCTO AS varchar(max)))) AS descripcion,
        LTRIM(RTRIM(CASE WHEN LTRIM(RTRIM(ISNULL(u.CABREVIATURA, ''))) <> ''
          THEN u.CABREVIATURA ELSE u.CNOMBREUNIDAD END)) AS unidad,
        LTRIM(RTRIM(mv.CVALORCLASIFICACION)) AS marcaLinea,
        LTRIM(RTRIM(p.CCLAVESAT)) AS claveSat,
        p.CIMPUESTO1 AS tasaIva,
        CASE @1
          WHEN 1 THEN p.CPRECIO1 WHEN 2 THEN p.CPRECIO2 WHEN 3 THEN p.CPRECIO3
          WHEN 4 THEN p.CPRECIO4 WHEN 5 THEN p.CPRECIO5 WHEN 6 THEN p.CPRECIO6
          WHEN 7 THEN p.CPRECIO7 WHEN 8 THEN p.CPRECIO8 WHEN 9 THEN p.CPRECIO9
          ELSE p.CPRECIO10
        END AS precio,
        ${EXISTENCIA_SQL} AS existencia
      FROM dbo.admProductos AS p
      LEFT JOIN dbo.admUnidadesMedidaPeso AS u
        ON u.CIDUNIDAD = CASE WHEN p.CIDUNIDADVENTA > 0
          THEN p.CIDUNIDADVENTA ELSE p.CIDUNIDADBASE END
        AND u.CIDUNIDAD > 0
      LEFT JOIN dbo.admClasificacionesValores AS mv
        ON mv.CIDVALORCLASIFICACION = p.CIDVALORCLASIFICACION1
        AND p.CIDVALORCLASIFICACION1 > 0
      WHERE p.CSTATUSPRODUCTO = 1
        AND LTRIM(RTRIM(p.CCODIGOPRODUCTO)) = @0
      `,
      [code, lista],
    )) as ProductoDetalleRow[];

    const row = rows[0];
    if (!row) return null;

    const precio = money(row.precio);
    return {
      codigo: text(row.codigo),
      nombre: text(row.nombre),
      descripcion: text(row.descripcion),
      unidad: text(row.unidad),
      marcaLinea: text(row.marcaLinea),
      claveSat: text(row.claveSat),
      tasaIva: money(row.tasaIva),
      precio: precio > 0 ? precio : null,
      listaPrecio: lista,
      existencia: row.existencia == null ? null : Number(row.existencia),
    };
  }

  /**
   * Resuelve código Contpaq por razón social exacta.
   * Si el catálogo no está disponible o no hay match único, regresa null.
   */
  async resolveClienteCodigoByNombre(nombre: string): Promise<string | null> {
    if (!CatalogDataSource?.isInitialized) return null;
    const term = nombre.trim();
    if (!term) return null;

    try {
      const rows = (await CatalogDataSource.query(
        `
        SELECT TOP 10
          LTRIM(RTRIM(CCODIGOCLIENTE)) AS codigo,
          LTRIM(RTRIM(CRAZONSOCIAL)) AS razonSocial
        FROM dbo.admClientes
        WHERE CESTATUS = 1
          AND CTIPOCLIENTE = 1
          AND LTRIM(RTRIM(CCODIGOCLIENTE)) NOT LIKE '(Ninguno)%'
          AND LOWER(LTRIM(RTRIM(CRAZONSOCIAL))) = LOWER(@0)
        ORDER BY CRAZONSOCIAL
        `,
        [term],
      )) as Array<{
        codigo: string | null;
        razonSocial: string | null;
      }>;

      const items = rows
        .map((r) => ({
          codigo: String(r.codigo ?? "").trim(),
          razonSocial: String(r.razonSocial ?? "").trim(),
        }))
        .filter((r) => r.codigo);

      if (items.length === 0) return null;
      if (items.length === 1) return items[0]!.codigo;

      // Varios matches ambiguos: no adivinar
      return null;
    } catch {
      return null;
    }
  }

  /**
   * Facturas timbradas (admDocumentos + admFoliosDigitales) por folio.
   * Un folio puede repetirse en otra serie: se devuelve cada documento.
   */
  async findFacturasByFolio(folio: number): Promise<FacturaDocumento[]> {
    return this.queryFacturas("d.CFOLIO = @0", [folio]);
  }

  async findFacturaByDocumentoId(
    idDocumento: number,
  ): Promise<FacturaDocumento | null> {
    const items = await this.queryFacturas("d.CIDDOCUMENTO = @0", [idDocumento]);
    return items[0] ?? null;
  }

  /** Agentes de venta Contpaq (admAgentes) — útiles para filtrar clientes. */
  async listAgentes(): Promise<CatalogAgente[]> {
    this.ensureReady();
    const rows = (await CatalogDataSource!.query(`
      SELECT
        a.CIDAGENTE AS id,
        LTRIM(RTRIM(a.CCODIGOAGENTE)) AS codigo,
        LTRIM(RTRIM(a.CNOMBREAGENTE)) AS nombre,
        LTRIM(RTRIM(z.CVALORCLASIFICACION)) AS zona
      FROM dbo.admAgentes AS a
      LEFT JOIN dbo.admClasificacionesValores AS z
        ON z.CIDVALORCLASIFICACION = a.CIDVALORCLASIFICACION1
        AND a.CIDVALORCLASIFICACION1 > 0
      WHERE a.CIDAGENTE > 0
        AND LTRIM(RTRIM(a.CCODIGOAGENTE)) NOT LIKE '(Ninguno)%'
      ORDER BY a.CNOMBREAGENTE
    `)) as Array<{
      id: number;
      codigo: string;
      nombre: string;
      zona: string | null;
    }>;

    return rows.map((r) => ({
      id: Number(r.id),
      codigo: String(r.codigo ?? "").trim(),
      nombre: String(r.nombre ?? "").trim(),
      zona: String(r.zona ?? "").trim(),
    }));
  }

  private async queryFacturas(
    where: string,
    params: unknown[],
  ): Promise<FacturaDocumento[]> {
    this.ensureReady();

    const sql = `
      SELECT
        d.CIDDOCUMENTO AS idDocumento,
        d.CFOLIO AS factura,
        LTRIM(RTRIM(d.CSERIEDOCUMENTO)) AS serie,
        CONVERT(varchar(19), d.CFECHA, 120) AS fechaDocumento,
        d.CTOTAL AS totalFactura,
        LTRIM(RTRIM(f.CUUID)) AS uuid,
        CONVERT(varchar(19), f.CFECHAEMI, 120) AS fechaTimbrado,
        CONVERT(varchar(8), f.CHORAEMI, 108) AS horaTimbrado,
        f.CESTADO AS estadoTimbrado,
        c.CIDCLIENTEPROVEEDOR AS idCliente,
        LTRIM(RTRIM(c.CCODIGOCLIENTE)) AS codigoCliente,
        LTRIM(RTRIM(c.CRAZONSOCIAL)) AS cliente,
        LTRIM(RTRIM(c.CRFC)) AS rfc,
        p.CIDPRODUCTO AS idProducto,
        LTRIM(RTRIM(p.CCODIGOPRODUCTO)) AS codigoProducto,
        LTRIM(RTRIM(p.CNOMBREPRODUCTO)) AS producto,
        m.CUNIDADES AS cantidad,
        m.CPRECIO AS precioUnitario,
        m.CTOTAL AS totalPartida,
        m.CIDMOVIMIENTO AS idMovimiento
      FROM dbo.admDocumentos AS d
      INNER JOIN dbo.admFoliosDigitales AS f
        ON f.CIDDOCTO = d.CIDDOCUMENTO
        AND f.CUUID IS NOT NULL
        AND LTRIM(RTRIM(f.CUUID)) <> ''
      LEFT JOIN dbo.admClientes AS c
        ON c.CIDCLIENTEPROVEEDOR = d.CIDCLIENTEPROVEEDOR
      LEFT JOIN dbo.admMovimientos AS m
        ON m.CIDDOCUMENTO = d.CIDDOCUMENTO
      LEFT JOIN dbo.admProductos AS p
        ON p.CIDPRODUCTO = m.CIDPRODUCTO
      WHERE ${where}
      ORDER BY d.CIDDOCUMENTO, f.CFECHAEMI DESC, m.CIDMOVIMIENTO
    `;

    const rows = (await CatalogDataSource!.query(sql, params)) as FacturaRow[];
    return this.groupFacturas(rows);
  }

  private groupFacturas(rows: FacturaRow[]): FacturaDocumento[] {
    const byDocumento = new Map<number, FacturaDocumento>();
    const seenMovimientos = new Map<number, Set<number>>();

    for (const row of rows) {
      const idDocumento = Number(row.idDocumento);
      if (!Number.isInteger(idDocumento) || idDocumento <= 0) continue;

      let doc = byDocumento.get(idDocumento);
      if (!doc) {
        doc = {
          idDocumento,
          factura: Number(row.factura) || 0,
          serie: text(row.serie),
          fechaDocumento: text(row.fechaDocumento) || null,
          totalFactura: money(row.totalFactura),
          uuid: text(row.uuid),
          fechaTimbrado: text(row.fechaTimbrado) || null,
          horaTimbrado: text(row.horaTimbrado) || null,
          estadoTimbrado:
            row.estadoTimbrado == null || row.estadoTimbrado === ""
              ? null
              : Number(row.estadoTimbrado),
          idCliente:
            row.idCliente == null ? null : Number(row.idCliente) || null,
          codigoCliente: text(row.codigoCliente),
          cliente: text(row.cliente),
          rfc: text(row.rfc),
          partidas: [],
        };
        byDocumento.set(idDocumento, doc);
        seenMovimientos.set(idDocumento, new Set());
      }

      const idMovimiento = Number(row.idMovimiento);
      if (!Number.isInteger(idMovimiento) || idMovimiento <= 0) continue;
      const seen = seenMovimientos.get(idDocumento)!;
      if (seen.has(idMovimiento)) continue;
      seen.add(idMovimiento);

      const partida: FacturaPartida = {
        codigoProducto: text(row.codigoProducto),
        producto: text(row.producto),
        cantidad: money(row.cantidad),
        precioUnitario: money(row.precioUnitario),
        totalPartida: money(row.totalPartida),
      };
      if (!partida.codigoProducto && !partida.producto && partida.cantidad === 0) {
        continue;
      }
      doc.partidas.push(partida);
    }

    return [...byDocumento.values()];
  }

  private mapItems(
    rows: Array<{ codigo: string | null; nombre: string | null }>,
  ): CatalogItem[] {
    return rows
      .map((r) => ({
        codigo: String(r.codigo ?? "").trim(),
        nombre: String(r.nombre ?? "").trim(),
      }))
      .filter((r) => r.codigo && r.nombre);
  }
}

type ClienteDetalleRow = {
  codigo: string | null;
  nombre: string | null;
  rfc: string | null;
  clasificacion: string | null;
  calle: string | null;
  numeroExterior: string | null;
  numeroInterior: string | null;
  colonia: string | null;
  codigoPostal: string | null;
  municipio: string | null;
  ciudad: string | null;
  estado: string | null;
  pais: string | null;
  telefono: string | null;
  correoCliente: string | null;
  correoDomicilio: string | null;
  moneda: string | null;
  diasCredito: number | string | null;
  listaPrecio: number | string | null;
  agenteId: number | null;
  agenteCodigo: string | null;
  agenteNombre: string | null;
  agenteZona: string | null;
};

type ProductoDetalleRow = {
  codigo: string | null;
  nombre: string | null;
  descripcion: string | null;
  unidad: string | null;
  marcaLinea: string | null;
  claveSat: string | null;
  tasaIva: number | string | null;
  precio: number | string | null;
  existencia: number | string | null;
};

type FacturaRow = {
  idDocumento: number;
  factura: number | string | null;
  serie: string | null;
  fechaDocumento: string | null;
  totalFactura: number | string | null;
  uuid: string | null;
  fechaTimbrado: string | null;
  horaTimbrado: string | null;
  estadoTimbrado: number | string | null;
  idCliente: number | null;
  codigoCliente: string | null;
  cliente: string | null;
  rfc: string | null;
  idProducto: number | null;
  codigoProducto: string | null;
  producto: string | null;
  cantidad: number | string | null;
  precioUnitario: number | string | null;
  totalPartida: number | string | null;
  idMovimiento: number | null;
};

function text(value: unknown): string {
  return String(value ?? "").trim();
}

function money(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 1e6) / 1e6;
}
