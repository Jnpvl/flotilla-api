import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
} from "typeorm";
import { numericTransformer } from "../utils/numeric-transformer.js";
import type { CotizacionLinea } from "./cotizacion-linea.entity.js";
import type { Usuario } from "./usuario.entity.js";

@Entity({ name: "cotizaciones" })
@Index("UX_cotizaciones_folio", ["folio"], { unique: true })
export class Cotizacion {
  @PrimaryGeneratedColumn()
  id!: number;

  /** COT-AAAA-NNNN; consecutivo global que reinicia cada año (cotizacion_folios). */
  @Column({ type: "nvarchar", length: 20 })
  folio!: string;

  /** Fecha de la cotización (YYYY-MM-DD wall clock). */
  @Column({ type: "nvarchar", length: 10 })
  fecha!: string;

  @Column({ name: "vigencia_dias", type: "int" })
  vigenciaDias!: number;

  /** fecha + vigencia_dias (YYYY-MM-DD). */
  @Column({ name: "valida_hasta", type: "nvarchar", length: 10 })
  validaHasta!: string;

  /** Código Contpaq del cliente (admClientes.CCODIGOCLIENTE). */
  @Column({ name: "cliente_codigo", type: "nvarchar", length: 40 })
  clienteCodigo!: string;

  @Column({ name: "cliente_razon_social", type: "nvarchar", length: 160 })
  clienteRazonSocial!: string;

  @Column({ name: "cliente_rfc", type: "nvarchar", length: 20, default: "" })
  clienteRfc!: string;

  @Column({ name: "cliente_clasificacion", type: "nvarchar", length: 80, default: "" })
  clienteClasificacion!: string;

  @Column({ name: "cliente_direccion", type: "nvarchar", length: 300, default: "" })
  clienteDireccion!: string;

  @Column({ name: "cliente_ciudad", type: "nvarchar", length: 80, default: "" })
  clienteCiudad!: string;

  @Column({ name: "cliente_estado", type: "nvarchar", length: 80, default: "" })
  clienteEstado!: string;

  @Column({ name: "cliente_telefono", type: "nvarchar", length: 40, default: "" })
  clienteTelefono!: string;

  @Column({ name: "cliente_correo", type: "nvarchar", length: 120, default: "" })
  clienteCorreo!: string;

  @Column({ name: "atencion_a", type: "nvarchar", length: 120, default: "" })
  atencionA!: string;

  @Column({ name: "atencion_contacto", type: "nvarchar", length: 160, default: "" })
  atencionContacto!: string;

  @Column({ name: "lugar_entrega", type: "nvarchar", length: 300, default: "" })
  lugarEntrega!: string;

  @Column({ name: "zona_vendedor", type: "nvarchar", length: 160, default: "" })
  zonaVendedor!: string;

  @Column({ type: "nvarchar", length: 3, default: "MXN" })
  moneda!: string;

  @Column({ name: "condiciones_pago", type: "nvarchar", length: 120, default: "" })
  condicionesPago!: string;

  @Column({ name: "tiempo_entrega", type: "nvarchar", length: 120, default: "" })
  tiempoEntrega!: string;

  /** Nombre del usuario que creó la cotización. */
  @Column({ type: "nvarchar", length: 120, default: "" })
  elaboro!: string;

  @Column({ type: "nvarchar", length: 1000, default: "" })
  observaciones!: string;

  @Column({ type: "decimal", precision: 18, scale: 2, transformer: numericTransformer })
  subtotal!: number;

  @Column({
    name: "importe_tasa16",
    type: "decimal",
    precision: 18,
    scale: 2,
    transformer: numericTransformer,
  })
  importeTasa16!: number;

  @Column({
    name: "importe_tasa0",
    type: "decimal",
    precision: 18,
    scale: 2,
    transformer: numericTransformer,
  })
  importeTasa0!: number;

  @Column({ name: "iva16", type: "decimal", precision: 18, scale: 2, transformer: numericTransformer })
  iva16!: number;

  @Column({ type: "decimal", precision: 18, scale: 2, transformer: numericTransformer })
  total!: number;

  @Column({ name: "vendedor_id", type: "int" })
  vendedorId!: number;

  @ManyToOne("Usuario", { nullable: false })
  @JoinColumn({ name: "vendedor_id" })
  vendedor!: Usuario;

  @OneToMany("CotizacionLinea", "cotizacion", { cascade: ["insert"] })
  lineas!: CotizacionLinea[];

  @Column({ name: "created_at", type: "datetime2" })
  createdAt!: Date;

  @Column({ name: "updated_at", type: "datetime2" })
  updatedAt!: Date;
}
