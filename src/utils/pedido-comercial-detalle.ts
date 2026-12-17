export type LineaPedidoComercial = {
  codigo: string;
  nombre: string;
  cantidad: number;
  precioSinIva: number | null;
  cantidadSurtida: number | null;
};

export function buildPedidoDetalle(
  lineas: LineaPedidoComercial[],
  notas: string,
): string {
  const lines = lineas.map((l) => {
    let line = `${l.codigo} x${l.cantidad} | ${l.nombre}`;
    if (l.precioSinIva != null && Number.isFinite(l.precioSinIva)) {
      const n = Math.round(l.precioSinIva * 100) / 100;
      line += ` | precio:${Number.isInteger(n) ? String(n) : n.toFixed(2)}`;
    }
    if (l.cantidadSurtida != null) {
      line += ` | surtido:${l.cantidadSurtida}`;
    }
    return line;
  });
  if (notas) {
    lines.push(`Notas: ${notas}`);
  }
  return lines.join("\n");
}

/** Límite app; columna BD es nvarchar(max). */
export const DETALLE_MAX_LEN = 8000;

export function parsePedidoDetalle(detalle: string | null): {
  lineas: LineaPedidoComercial[];
  notas: string;
} {
  if (!detalle?.trim()) return { lineas: [], notas: "" };
  const lineas: LineaPedidoComercial[] = [];
  let notas = "";
  for (const raw of detalle.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    if (line.toLowerCase().startsWith("notas:")) {
      notas = line.slice(6).trim();
      continue;
    }
    const match =
      /^(\S+)\s+x(\d+)\s*\|\s*(.+?)(?:\s*\|\s*precio:([\d.]+))?(?:\s*\|\s*surtido:(\d+))?$/i.exec(
        line,
      );
    if (match) {
      lineas.push({
        codigo: match[1] ?? "",
        cantidad: Number(match[2]) || 1,
        nombre: (match[3] ?? "").trim(),
        precioSinIva:
          match[4] !== undefined && match[4] !== ""
            ? Number(match[4])
            : null,
        cantidadSurtida: match[5] !== undefined ? Number(match[5]) : null,
      });
    }
  }
  return { lineas, notas };
}

/** Identidad de productos/cantidades/precio (ignora surtido). */
export function productFingerprint(lineas: LineaPedidoComercial[]): string {
  return lineas
    .map((l) => `${l.codigo}:${l.cantidad}:${l.precioSinIva ?? ""}`)
    .sort()
    .join("|");
}

export function detalleProductFingerprint(detalle: string | null): string {
  return productFingerprint(parsePedidoDetalle(detalle).lineas);
}

/**
 * Conserva productos del base; solo aplica surtido del incoming.
 * Nunca trunca de forma que se pierdan líneas: si no cabe, lanza error.
 */
export function applySurtidoOntoDetalle(
  baseDetalle: string | null,
  incomingDetalle: string | null,
): string | null {
  const base = parsePedidoDetalle(baseDetalle);
  if (base.lineas.length === 0) {
    return typeof incomingDetalle === "string" && incomingDetalle.trim()
      ? incomingDetalle.trim().slice(0, DETALLE_MAX_LEN)
      : null;
  }
  const incoming = parsePedidoDetalle(incomingDetalle);
  const surtidoByCode = new Map(
    incoming.lineas.map((l) => [l.codigo, l.cantidadSurtida]),
  );
  const merged = base.lineas.map((l) => ({
    ...l,
    cantidadSurtida: surtidoByCode.has(l.codigo)
      ? (surtidoByCode.get(l.codigo) ?? null)
      : l.cantidadSurtida,
  }));
  const notas = incoming.notas || base.notas;
  const result = buildPedidoDetalle(merged, notas);
  if (result.length > DETALLE_MAX_LEN) {
    const truncated = result.slice(0, DETALLE_MAX_LEN);
    if (parsePedidoDetalle(truncated).lineas.length !== merged.length) {
      throw Object.assign(
        new Error(
          "El detalle del pedido es demasiado largo al guardar surtido. Reduce notas o nombres antes de continuar.",
        ),
        { status: 400, code: "DETALLE_TOO_LONG" },
      );
    }
    return truncated;
  }
  return result;
}

/** Quita `| surtido:N` de cada línea. */
export function stripSurtidoFromDetalle(detalle: string | null): string | null {
  if (!detalle?.trim()) return detalle;
  const lines = detalle.split("\n").map((raw) => {
    const line = raw.trim();
    if (!line || line.toLowerCase().startsWith("notas:")) return raw;
    return raw.replace(/\s*\|\s*surtido:\d+\s*$/i, "");
  });
  return lines.join("\n");
}

export type BackorderLinea = {
  codigo: string;
  nombre: string;
  cantidadSolicitada: number;
  cantidadNegada: number;
  existencia: number;
};

/**
 * Conserva backorders de productos que ya no están en el detalle (se negaron
 * por completo y salieron de las líneas). Sin esto, un re-guardado los borra.
 */
export function conservarBackordersAusentesDelDetalle(
  calculados: BackorderLinea[],
  previos: ReadonlyArray<BackorderLinea>,
  detalle: string | null,
): BackorderLinea[] {
  const enDetalle = new Set(
    parsePedidoDetalle(detalle).lineas.map((l) =>
      l.codigo.trim().toLowerCase(),
    ),
  );
  const merged = new Map(
    calculados.map((b) => [b.codigo.trim().toLowerCase(), b]),
  );
  for (const prev of previos) {
    const key = prev.codigo.trim().toLowerCase();
    if (enDetalle.has(key) || merged.has(key)) continue;
    merged.set(key, {
      codigo: prev.codigo,
      nombre: prev.nombre,
      cantidadSolicitada: prev.cantidadSolicitada,
      cantidadNegada: prev.cantidadNegada,
      existencia: prev.existencia,
    });
  }
  return [...merged.values()];
}

/**
 * Recorta cada producto a la existencia disponible y devuelve lo negado.
 *
 * - `existencias`: código (minúsculas) → existencia; null o ausente = sin límite.
 * - Un producto cuya cantidad no cambió respecto a `prevDetalle` conserva su
 *   backorder previo (`prevNegadas`): guardar sin tocarlo no lo pierde y, si
 *   ya hay existencia, se surte. Si el vendedor cambió la cantidad, vale la nueva.
 * - Si no hay nada que ajustar devuelve el mismo texto sin reformatearlo.
 */
export function aplicarExistenciaADetalle(
  detalle: string,
  prevDetalle: string | null,
  prevNegadas: ReadonlyMap<string, number>,
  existencias: ReadonlyMap<string, number | null>,
): { detalle: string; backorders: BackorderLinea[] } {
  const parsed = parsePedidoDetalle(detalle);

  const prevCantidades = new Map<string, number>();
  for (const l of parsePedidoDetalle(prevDetalle).lineas) {
    const key = l.codigo.toLowerCase();
    prevCantidades.set(key, (prevCantidades.get(key) ?? 0) + l.cantidad);
  }

  const totales = new Map<string, { total: number; veces: number }>();
  for (const l of parsed.lineas) {
    const key = l.codigo.toLowerCase();
    const acc = totales.get(key) ?? { total: 0, veces: 0 };
    acc.total += l.cantidad;
    acc.veces += 1;
    totales.set(key, acc);
  }

  const surtir = new Map<string, number>();
  const backorders: BackorderLinea[] = [];
  let changed = false;

  for (const [key, { total, veces }] of totales) {
    const existencia = existencias.get(key);
    if (existencia == null) continue;
    const sinCambio = prevCantidades.get(key) === total;
    const solicitada = total + (sinCambio ? (prevNegadas.get(key) ?? 0) : 0);
    const disponible = Math.max(0, Math.floor(existencia));
    const cantidad = Math.min(solicitada, disponible);
    surtir.set(key, cantidad);
    if (cantidad !== total || veces > 1) changed = true;
    if (solicitada > cantidad) {
      const base = parsed.lineas.find((l) => l.codigo.toLowerCase() === key);
      backorders.push({
        codigo: base?.codigo ?? key,
        nombre: base?.nombre ?? "",
        cantidadSolicitada: solicitada,
        cantidadNegada: solicitada - cantidad,
        existencia: disponible,
      });
    }
  }

  if (!changed) return { detalle, backorders };

  const vistos = new Set<string>();
  const lineas: LineaPedidoComercial[] = [];
  for (const l of parsed.lineas) {
    const key = l.codigo.toLowerCase();
    if (!surtir.has(key)) {
      lineas.push(l);
      continue;
    }
    if (vistos.has(key)) continue;
    vistos.add(key);
    const cantidad = surtir.get(key) ?? 0;
    if (cantidad > 0) lineas.push({ ...l, cantidad });
  }
  return { detalle: buildPedidoDetalle(lineas, parsed.notas), backorders };
}
