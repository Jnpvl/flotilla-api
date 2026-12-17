import { Column, Entity, PrimaryColumn } from "typeorm";

/** Último consecutivo usado por año; garantiza folios únicos sin reutilizar. */
@Entity({ name: "cotizacion_folios" })
export class CotizacionFolio {
  @PrimaryColumn({ type: "int" })
  anio!: number;

  @Column({ type: "int", default: 0 })
  ultimo!: number;
}
