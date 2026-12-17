import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import pdfMake from "pdfmake/build/pdfmake.js";
import pdfFonts from "pdfmake/build/vfs_fonts.js";
import type {
  Content,
  TableCell,
  TDocumentDefinitions,
} from "pdfmake/interfaces.js";
import type { CotizacionPublic } from "../interfaces/cotizacion.interface.js";

pdfMake.addVirtualFileSystem(pdfFonts);

const BRAND = "#004a59";
const GRAY = "#6b7280";
const BORDER = "#d1d5db";
const EJECUTIVO_PIE = "Ejecutivo de ventas · PROMACSON, S.A. DE C.V.";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOGO_PATH = path.resolve(__dirname, "../../assets/brand/logo.png");

let logoDataUrl: string | null | undefined;

function loadLogo(): string | null {
  if (logoDataUrl !== undefined) return logoDataUrl;
  try {
    const buf = fs.readFileSync(LOGO_PATH);
    logoDataUrl = `data:image/png;base64,${buf.toString("base64")}`;
  } catch {
    logoDataUrl = null;
  }
  return logoDataUrl;
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function importeLinea(cantidad: number, precioUnitario: number): number {
  return round2((Number(cantidad) || 0) * (Number(precioUnitario) || 0));
}

function calcTotales(lineas: CotizacionPublic["lineas"]) {
  let piezas = 0;
  let importeTasa16 = 0;
  let importeTasa0 = 0;
  for (const linea of lineas) {
    piezas += Number(linea.cantidad) || 0;
    const importe = importeLinea(linea.cantidad, linea.precioUnitario);
    if (linea.tasaIva === 16) importeTasa16 += importe;
    else importeTasa0 += importe;
  }
  importeTasa16 = round2(importeTasa16);
  importeTasa0 = round2(importeTasa0);
  const subtotal = round2(importeTasa16 + importeTasa0);
  const iva16 = round2(importeTasa16 * 0.16);
  return {
    partidas: lineas.length,
    piezas,
    subtotal,
    importeTasa16,
    importeTasa0,
    iva16,
    total: round2(subtotal + iva16),
  };
}

function formatMoney(value: number, moneda = "MXN"): string {
  const currency = /^[A-Z]{3}$/.test(moneda) ? moneda : "MXN";
  return new Intl.NumberFormat("es-MX", { style: "currency", currency }).format(
    Number(value) || 0,
  );
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat("es-MX").format(Number(value) || 0);
}

function formatWallClockDay(value: string | null | undefined): string {
  if (!value) return "—";
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
  if (!match) return value;
  const [, y, mo, d] = match;
  return `${d}/${mo}/${y}`;
}

function cotizacionNotas(validaHasta: string): string[] {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(validaHasta.trim());
  const fecha = match ? `${match[3]}/${match[2]}/${match[1]}` : "___";
  return [
    `Precios en moneda nacional. Vigencia de la cotización hasta el ${fecha}.`,
    "Precios sujetos a disponibilidad de inventario al momento de confirmar el pedido.",
    "Los productos con tasa 0% de IVA se indican en la columna IVA; el resto causa IVA al 16%.",
    "Para facturación se requiere constancia de situación fiscal, uso de CFDI y forma de pago.",
    "Cambios o devoluciones únicamente en empaque original y dentro de los 5 días posteriores a la entrega.",
    "Existencias al día de la cotización.",
  ];
}

function dato(label: string, value: string): TableCell[] {
  return [
    { text: label, bold: true, color: GRAY },
    { text: value || "—" },
  ];
}

function caja(titulo: string, filas: TableCell[][]): Content {
  return {
    table: {
      widths: ["*"],
      body: [
        [
          {
            text: titulo.toUpperCase(),
            bold: true,
            color: "#ffffff",
            fillColor: BRAND,
            fontSize: 7.5,
            margin: [4, 2, 4, 2],
          },
        ],
        [
          {
            table: { widths: ["auto", "*"], body: filas },
            layout: "noBorders",
            margin: [2, 2, 2, 2],
          },
        ],
      ],
    },
    layout: {
      hLineColor: () => BORDER,
      vLineColor: () => BORDER,
      hLineWidth: () => 0.7,
      vLineWidth: () => 0.7,
    },
  };
}

function buildDocDefinition(
  c: CotizacionPublic,
  logo: string | null,
): TDocumentDefinitions {
  const t = calcTotales(c.lineas);
  const money = (value: number) => formatMoney(value, c.moneda);
  const day = (value: string) => formatWallClockDay(value);

  const encabezado: Content = {
    columns: [
      ...(logo ? [{ image: logo, width: 40, height: 40 }] : []),
      {
        width: "*",
        margin: [logo ? 8 : 0, 4, 0, 0],
        stack: [
          {
            text: "PROMACSON, S.A. DE C.V.",
            bold: true,
            fontSize: 13,
            color: BRAND,
          },
          {
            text: "COTIZACIÓN",
            fontSize: 7.5,
            color: GRAY,
            characterSpacing: 1,
          },
        ],
      },
      {
        width: "auto",
        table: {
          body: [
            [
              { text: "FOLIO", bold: true, color: GRAY, alignment: "right" },
              {
                text: c.folio,
                bold: true,
                fontSize: 11,
                color: BRAND,
                alignment: "right",
              },
            ],
            [
              { text: "FECHA", bold: true, color: GRAY, alignment: "right" },
              { text: day(c.fecha), alignment: "right" },
            ],
            [
              {
                text: "VÁLIDA HASTA",
                bold: true,
                color: GRAY,
                alignment: "right",
              },
              { text: day(c.validaHasta), alignment: "right" },
            ],
            [
              {
                text: "VIGENCIA (DÍAS)",
                bold: true,
                color: GRAY,
                alignment: "right",
              },
              { text: String(c.vigenciaDias), alignment: "right" },
            ],
          ],
        },
        layout: "noBorders",
      },
    ],
  };

  const cliente = caja("Datos del cliente", [
    dato("N° cliente", c.cliente.codigo),
    dato("Razón social", c.cliente.razonSocial),
    dato("RFC", c.cliente.rfc),
    dato("Clasificación", c.cliente.clasificacion),
    dato("Dirección", c.cliente.direccion),
    dato("Ciudad", c.cliente.ciudad),
    dato("Estado", c.cliente.estado),
    dato("Tel.", c.cliente.telefono),
    dato("Correo", c.cliente.correo),
  ]);

  const atencion = caja("Atención y entrega", [
    dato("Atención a", c.atencionA),
    dato("Teléfono/correo", c.atencionContacto),
    dato("Lugar de entrega", c.lugarEntrega),
  ]);

  const datosCotizacion = caja("Datos de la cotización", [
    dato("Zona/vendedor", c.zonaVendedor),
    dato("Moneda", c.moneda),
    dato("Cond. de pago", c.condicionesPago),
    dato("Tiempo de entrega", c.tiempoEntrega),
    dato("Elaboró", c.elaboro),
  ]);

  const cabecera = (
    text: string,
    alignment: "left" | "right" = "left",
  ): TableCell => ({
    text: text.toUpperCase(),
    bold: true,
    color: "#ffffff",
    fillColor: BRAND,
    fontSize: 7,
    alignment,
    margin: [0, 2, 0, 2],
  });

  const filasPartidas: TableCell[][] = c.lineas.map((linea, index) => [
    { text: String(index + 1) },
    { text: linea.codigo, fontSize: 7 },
    {
      stack: [
        { text: linea.descripcion },
        ...(linea.tiempoEntrega
          ? [
              {
                text: `Tiempo de entrega: ${linea.tiempoEntrega}`,
                bold: true,
                margin: [0, 1, 0, 0] as [number, number, number, number],
              },
            ]
          : []),
      ],
    },
    { text: linea.unidad },
    { text: formatNumber(linea.cantidad), alignment: "right" },
    { text: money(linea.precioUnitario), alignment: "right" },
    { text: `${linea.tasaIva}%`, alignment: "right" },
    {
      text: money(importeLinea(linea.cantidad, linea.precioUnitario)),
      alignment: "right",
      bold: true,
    },
  ]);

  const partidas: Content = {
    table: {
      headerRows: 1,
      dontBreakRows: true,
      widths: [16, 46, "*", 28, 28, 54, 24, 58],
      body: [
        [
          cabecera("N°"),
          cabecera("Código"),
          cabecera("Descripción"),
          cabecera("Unidad"),
          cabecera("Cant.", "right"),
          cabecera("Precio unit.", "right"),
          cabecera("IVA", "right"),
          cabecera("Importe", "right"),
        ],
        ...filasPartidas,
      ],
    },
    fontSize: 7.5,
    layout: {
      hLineWidth: (i, node) =>
        i === 0 || i === 1 || i === node.table.body.length ? 0 : 0.5,
      hLineColor: () => BORDER,
      vLineWidth: () => 0,
      paddingTop: () => 2.5,
      paddingBottom: () => 2.5,
      paddingLeft: () => 3,
      paddingRight: () => 3,
    },
  };

  const tablaTotales: Content = {
    table: {
      widths: ["*", "auto"],
      body: [
        [
          { text: "Partidas cotizadas", color: GRAY },
          { text: String(t.partidas), alignment: "right" },
        ],
        [
          { text: "Piezas/unidades", color: GRAY },
          { text: formatNumber(t.piezas), alignment: "right" },
        ],
        [
          { text: "SUB-TOTAL", bold: true },
          { text: money(t.subtotal), alignment: "right" },
        ],
        [
          { text: "Importe tasa 16%", color: GRAY },
          { text: money(t.importeTasa16), alignment: "right" },
        ],
        [
          { text: "Importe tasa 0%", color: GRAY },
          { text: money(t.importeTasa0), alignment: "right" },
        ],
        [
          { text: "IVA 16%", bold: true },
          { text: money(t.iva16), alignment: "right" },
        ],
        [
          { text: "TOTAL", bold: true, fontSize: 10, color: BRAND },
          {
            text: money(t.total),
            bold: true,
            fontSize: 10,
            color: BRAND,
            alignment: "right",
          },
        ],
      ],
    },
    layout: {
      hLineWidth: (i, node) => (i === node.table.body.length - 1 ? 0.7 : 0),
      hLineColor: () => BORDER,
      vLineWidth: () => 0,
      paddingTop: () => 1.5,
      paddingBottom: () => 1.5,
    },
  };

  const observaciones: Content = {
    unbreakable: true,
    margin: [0, 10, 0, 0],
    columns: [
      {
        width: "*",
        stack: [
          { text: "OBSERVACIONES", bold: true, fontSize: 7.5, color: GRAY },
          { text: c.observaciones || "—", margin: [0, 3, 0, 0] },
        ],
      },
      { width: 190, stack: [tablaTotales] },
    ],
    columnGap: 14,
  };

  const condiciones: Content = {
    unbreakable: true,
    margin: [0, 12, 0, 0],
    stack: [
      {
        text: "CONDICIONES COMERCIALES",
        bold: true,
        fontSize: 7.5,
        color: GRAY,
      },
      {
        ol: cotizacionNotas(c.validaHasta),
        margin: [0, 3, 0, 0],
        fontSize: 8,
      },
    ],
  };

  const firma = (label: string): Content => ({
    stack: [
      {
        canvas: [
          {
            type: "line",
            x1: 0,
            y1: 0,
            x2: 150,
            y2: 0,
            lineWidth: 0.7,
            lineColor: GRAY,
          },
        ],
      },
      {
        text: label,
        color: GRAY,
        alignment: "center",
        margin: [0, 2, 0, 0],
      },
    ],
  });

  const aceptacion: Content = {
    unbreakable: true,
    margin: [0, 12, 0, 0],
    table: {
      widths: ["*"],
      body: [
        [
          {
            margin: [4, 4, 4, 6],
            stack: [
              {
                text: "ACEPTACIÓN DEL CLIENTE",
                bold: true,
                fontSize: 7.5,
                color: GRAY,
              },
              {
                margin: [0, 24, 0, 0],
                columns: [firma("Nombre"), firma("Firma"), firma("Fecha")],
                columnGap: 16,
              },
            ],
          },
        ],
      ],
    },
    layout: {
      hLineColor: () => BORDER,
      vLineColor: () => BORDER,
      hLineWidth: () => 0.7,
      vLineWidth: () => 0.7,
    },
  };

  const pie = `${c.elaboro ? `${c.elaboro} · ` : ""}${EJECUTIVO_PIE}`;

  return {
    pageSize: "A4",
    pageMargins: [28, 28, 28, 40],
    info: {
      title: `Cotización ${c.folio}`,
      author: "PROMACSON, S.A. DE C.V.",
    },
    defaultStyle: { fontSize: 8, lineHeight: 1.1 },
    content: [
      encabezado,
      {
        canvas: [
          {
            type: "line",
            x1: 0,
            y1: 4,
            x2: 539,
            y2: 4,
            lineWidth: 1.5,
            lineColor: BRAND,
          },
        ],
        margin: [0, 0, 0, 8],
      },
      {
        columns: [
          cliente,
          {
            stack: [
              atencion,
              { text: "", margin: [0, 4, 0, 0] },
              datosCotizacion,
            ],
          },
        ],
        columnGap: 10,
      },
      { text: "", margin: [0, 6, 0, 0] },
      partidas,
      observaciones,
      condiciones,
      aceptacion,
    ],
    footer: (currentPage, pageCount) => ({
      margin: [28, 8, 28, 0],
      columns: [
        { text: pie, color: "#4b5563", fontSize: 7.5 },
        {
          text: `Página ${currentPage} de ${pageCount}`,
          alignment: "right",
          color: GRAY,
          fontSize: 7.5,
        },
      ],
    }),
  };
}

/** Genera el PDF de cotización (mismo layout que la web con pdfmake). */
export async function buildCotizacionPdfBuffer(
  cotizacion: CotizacionPublic,
): Promise<Buffer> {
  const docDefinition = buildDocDefinition(cotizacion, loadLogo());
  const pdf = pdfMake.createPdf(docDefinition);
  const data = await pdf.getBuffer();
  return Buffer.isBuffer(data) ? data : Buffer.from(data);
}
