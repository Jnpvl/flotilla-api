-- Ampliar detalle de pedidos comerciales (antes nvarchar(2000)).
-- Ejecutar en la BD del API (MSSQL).

ALTER TABLE pedidos_comerciales
  ALTER COLUMN detalle nvarchar(max) NULL;
