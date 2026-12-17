import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from "typeorm";
import { numericTransformer } from "../utils/numeric-transformer.js";
import type { Cotizacion } from "./cotizacion.entity.js";

@Entity({ name: "cotizacion_lineas" })
export class CotizacionLinea {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ name: "cotizacion_id", type: "int" })
  cotizacionId!: number;

  @ManyToOne("Cotizacion", "lineas", { nullable: false, onDelete: "CASCADE" })
  @JoinColumn({ name: "cotizacion_id" })
  cotizacion!: Cotizacion;

  @Column({ type: "int" })
  orden!: number;

  /** Código Contpaq del producto (admProductos.CCODIGOPRODUCTO). */
  @Column({ type: "nvarchar", length: 40 })
  codigo!: string;

  @Column({ type: "nvarchar", length: 300 })
  descripcion!: string;

  @Column({ type: "nvarchar", length: 20, default: "" })
  unidad!: string;

  @Column({ type: "decimal", precision: 18, scale: 2, transformer: numericTransformer })
  cantidad!: number;

  /** Texto libre cuando no hay existencia (p. ej. "3 semanas"); vacío = aplica el tiempo de entrega de la cotización. */
  @Column({ name: "tiempo_entrega", type: "nvarchar", length: 120, default: "" })
  tiempoEntrega!: string;

  /** Capturado en la cotización; no se escribe nunca en Contpaq. */
  @Column({
    name: "precio_unitario",
    type: "decimal",
    precision: 18,
    scale: 2,
    transformer: numericTransformer,
  })
  precioUnitario!: number;

  /** 16 o 0 (porcentaje). */
  @Column({ name: "tasa_iva", type: "decimal", precision: 5, scale: 2, transformer: numericTransformer })
  tasaIva!: number;

  @Column({ type: "decimal", precision: 18, scale: 2, transformer: numericTransformer })
  importe!: number;
}
