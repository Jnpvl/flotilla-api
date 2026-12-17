import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from "typeorm";
import type { PedidoComercial } from "./pedido-comercial.entity.js";

/**
 * Piezas que se pidieron en un pedido comercial y no había en existencia
 * (almacén 2 de Contpaq) al guardarlo. Se recalcula en cada guardado mientras
 * el pedido esté en borrador o capturado.
 */
@Entity({ name: "pedido_comercial_backorders" })
@Index("IX_pedido_comercial_backorders_pedido", ["pedidoId"])
export class PedidoComercialBackorder {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ name: "pedido_id", type: "int" })
  pedidoId!: number;

  @ManyToOne("PedidoComercial", { nullable: false, onDelete: "CASCADE" })
  @JoinColumn({ name: "pedido_id" })
  pedido!: PedidoComercial;

  /** Código Contpaq del producto (admProductos.CCODIGOPRODUCTO). */
  @Column({ type: "nvarchar", length: 40 })
  codigo!: string;

  @Column({ type: "nvarchar", length: 300 })
  nombre!: string;

  /** Lo que pidió el vendedor. */
  @Column({ name: "cantidad_solicitada", type: "int" })
  cantidadSolicitada!: number;

  /** Lo que no se pudo surtir y queda en backorder. */
  @Column({ name: "cantidad_negada", type: "int" })
  cantidadNegada!: number;

  /** Existencia que había al momento de guardar. */
  @Column({ type: "int" })
  existencia!: number;

  @Column({ name: "created_at", type: "datetime2" })
  createdAt!: Date;

  /** El admin marcó que ya hay producto para avisar al cliente. */
  @Column({ name: "disponible_at", type: "datetime2", nullable: true })
  disponibleAt!: Date | null;

  /** El vendedor ya contactó al cliente por este faltante. */
  @Column({ name: "contactado_at", type: "datetime2", nullable: true })
  contactadoAt!: Date | null;
}
