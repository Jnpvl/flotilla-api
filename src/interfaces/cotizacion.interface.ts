export type TasaIvaCotizacion = 16 | 0;

export interface CotizacionClienteDto {
  codigo: string;
  direccion?: string;
  ciudad?: string;
  estado?: string;
  telefono?: string;
  correo?: string;
}

export interface CotizacionLineaDto {
  codigo: string;
  descripcion: string;
  unidad?: string;
  cantidad: number;
  /** Solo si no hay existencia suficiente (texto libre). */
  tiempoEntrega?: string;
  precioUnitario: number;
  tasaIva: number;
}

/** Cuerpo de POST/PUT; folio, totales, vendedor y "elaboró" los asigna el servidor. */
export interface SaveCotizacionDto {
  fecha: string;
  vigenciaDias: number;
  cliente: CotizacionClienteDto;
  atencionA?: string;
  atencionContacto?: string;
  lugarEntrega?: string;
  zonaVendedor?: string;
  moneda?: string;
  condicionesPago?: string;
  tiempoEntrega?: string;
  observaciones?: string;
  lineas: CotizacionLineaDto[];
}

export interface CotizacionActor {
  id: number;
  rol: string;
}

export interface CotizacionListQuery {
  page?: number;
  pageSize?: number;
  q?: string;
  vendedorId?: number;
  vigencia?: "vigente" | "vencida" | "";
}

export interface CotizacionLineaPublic {
  codigo: string;
  descripcion: string;
  unidad: string;
  cantidad: number;
  tiempoEntrega: string;
  precioUnitario: number;
  tasaIva: TasaIvaCotizacion;
}

export interface CotizacionResumenPublic {
  id: number;
  folio: string;
  fecha: string;
  vigenciaDias: number;
  validaHasta: string;
  cliente: {
    codigo: string;
    razonSocial: string;
    rfc: string;
    clasificacion: string;
    direccion: string;
    telefono: string;
    correo: string;
    ciudad: string;
    estado: string;
  };
  atencionA: string;
  atencionContacto: string;
  lugarEntrega: string;
  zonaVendedor: string;
  moneda: string;
  condicionesPago: string;
  tiempoEntrega: string;
  elaboro: string;
  observaciones: string;
  subtotal: number;
  importeTasa16: number;
  importeTasa0: number;
  iva16: number;
  total: number;
  vendedorId: number;
  vendedorNombre: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CotizacionListItemPublic extends CotizacionResumenPublic {
  partidas: number;
}

export interface CotizacionPublic extends CotizacionResumenPublic {
  lineas: CotizacionLineaPublic[];
}

export interface CotizacionListResult {
  items: CotizacionListItemPublic[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}
