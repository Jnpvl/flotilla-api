import type { ValueTransformer } from "typeorm";

/** decimal/numeric de SQL Server llega como string; en la app se usa number. */
export const numericTransformer: ValueTransformer = {
  to: (value: number | null | undefined) => value,
  from: (value: string | number | null | undefined) =>
    value == null ? value : Number(value),
};
