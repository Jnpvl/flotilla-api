import type { PedidoComercialEstatus } from "../constants/pedido-comercial-estatus.enum.js";

export interface CreatePedidoComercialDto {
  clienteNombre: string;
  /** Código Contpaq del cliente (opcional pero recomendado). */
  clienteCodigo?: string | null;
  detalle?: string | null;
  fechaPedido: string;
  estatus?: PedidoComercialEstatus;
  vendedorId: number;
}

export interface UpdatePedidoComercialDto {
  clienteNombre?: string;
  clienteCodigo?: string | null;
  detalle?: string | null;
  fechaPedido?: string;
  estatus?: PedidoComercialEstatus;
  /**
   * Facturista confirma que ya vio la lista de productos del vendedor
   * (obligatorio si requiereRevision está activo).
   */
  ackRevision?: boolean;
}

export interface PedidoComercialUpdateContext {
  /** Rol del usuario autenticado que hace el update. */
  actorRol?: string | undefined;
}

export interface PedidoComercialListQuery {
  page?: number;
  pageSize?: number;
  estatus?: PedidoComercialEstatus | "";
  q?: string;
  vendedorId?: number;
  /** Si true, omite pedidos en borrador (facturista). */
  excludeBorrador?: boolean;
}

export interface PedidoComercialBackorderPublic {
  codigo: string;
  nombre: string;
  cantidadSolicitada: number;
  cantidadNegada: number;
  /** Existencia que había al guardar el pedido. */
  existencia: number;
}

export interface BackorderResumenItem {
  id: number;
  pedidoId: number;
  vendedorId: number;
  clienteNombre: string;
  codigo: string;
  nombre: string;
  cantidadNegada: number;
  fechaPedido: string;
  /** Disponible hoy (Contpaq almacén 2 menos lo apartado en pedidos); null si no controla existencias. */
  existenciaActual: number | null;
  /** Ya hay suficiente disponible para cubrir lo negado (repartido por antigüedad). */
  alcanza: boolean;
  /** Wall clock "YYYY-MM-DDTHH:mm:ss" en que el admin marcó producto disponible. */
  disponibleAt: string | null;
  contactadoAt: string | null;
}

export interface BackorderAviso {
  id: number;
  pedidoId: number;
  clienteNombre: string;
  codigo: string;
  nombre: string;
  cantidadNegada: number;
  disponibleAt: string;
}

export interface BackorderResumen {
  dias: number;
  desde: string;
  items: BackorderResumenItem[];
}

export interface PedidoComercialPublic {
  id: number;
  clienteNombre: string;
  clienteCodigo: string | null;
  detalle: string | null;
  fechaPedido: string;
  estatus: PedidoComercialEstatus;
  vendedorId: number;
  vendedorNombre: string | null;
  createdAt: string;
  updatedAt: string;
  capturadoAt: string | null;
  prefacturadoAt: string | null;
  facturadoAt: string | null;
  requiereRevision: boolean;
  modificadoEnPrefacturaAt: string | null;
  /** Productos que se pidieron de más respecto a la existencia al guardar. */
  backorders: PedidoComercialBackorderPublic[];
}

export interface PedidoComercialListResult {
  items: PedidoComercialPublic[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}
