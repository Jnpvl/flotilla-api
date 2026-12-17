/*
  Módulo de cotizaciones — script (SQL Server)
  Para ambientes con DB_SYNC=false. Idempotente: se puede correr más de una vez.
  Ejecutar en la BD del API (no en la de Contpaq).

  Crea:
  - dbo.cotizacion_folios  (último consecutivo por año; folio COT-AAAA-NNNN)
  - dbo.cotizaciones       (encabezado, cliente, totales)
  - dbo.cotizacion_lineas  (partidas)
*/

IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'cotizacion_folios' AND schema_id = SCHEMA_ID('dbo'))
BEGIN
  CREATE TABLE dbo.cotizacion_folios (
    anio INT NOT NULL CONSTRAINT PK_cotizacion_folios PRIMARY KEY,
    ultimo INT NOT NULL CONSTRAINT DF_cotizacion_folios_ultimo DEFAULT 0
  );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'cotizaciones' AND schema_id = SCHEMA_ID('dbo'))
BEGIN
  CREATE TABLE dbo.cotizaciones (
    id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_cotizaciones PRIMARY KEY,
    folio NVARCHAR(20) NOT NULL,
    fecha NVARCHAR(10) NOT NULL,
    vigencia_dias INT NOT NULL,
    valida_hasta NVARCHAR(10) NOT NULL,
    cliente_codigo NVARCHAR(40) NOT NULL,
    cliente_razon_social NVARCHAR(160) NOT NULL,
    cliente_rfc NVARCHAR(20) NOT NULL CONSTRAINT DF_cotizaciones_cliente_rfc DEFAULT '',
    cliente_clasificacion NVARCHAR(80) NOT NULL CONSTRAINT DF_cotizaciones_cliente_clasificacion DEFAULT '',
    cliente_direccion NVARCHAR(300) NOT NULL CONSTRAINT DF_cotizaciones_cliente_direccion DEFAULT '',
    cliente_ciudad NVARCHAR(80) NOT NULL CONSTRAINT DF_cotizaciones_cliente_ciudad DEFAULT '',
    cliente_estado NVARCHAR(80) NOT NULL CONSTRAINT DF_cotizaciones_cliente_estado DEFAULT '',
    cliente_telefono NVARCHAR(40) NOT NULL CONSTRAINT DF_cotizaciones_cliente_telefono DEFAULT '',
    cliente_correo NVARCHAR(120) NOT NULL CONSTRAINT DF_cotizaciones_cliente_correo DEFAULT '',
    atencion_a NVARCHAR(120) NOT NULL CONSTRAINT DF_cotizaciones_atencion_a DEFAULT '',
    atencion_contacto NVARCHAR(160) NOT NULL CONSTRAINT DF_cotizaciones_atencion_contacto DEFAULT '',
    lugar_entrega NVARCHAR(300) NOT NULL CONSTRAINT DF_cotizaciones_lugar_entrega DEFAULT '',
    zona_vendedor NVARCHAR(160) NOT NULL CONSTRAINT DF_cotizaciones_zona_vendedor DEFAULT '',
    moneda NVARCHAR(3) NOT NULL CONSTRAINT DF_cotizaciones_moneda DEFAULT 'MXN',
    condiciones_pago NVARCHAR(120) NOT NULL CONSTRAINT DF_cotizaciones_condiciones_pago DEFAULT '',
    tiempo_entrega NVARCHAR(120) NOT NULL CONSTRAINT DF_cotizaciones_tiempo_entrega DEFAULT '',
    elaboro NVARCHAR(120) NOT NULL CONSTRAINT DF_cotizaciones_elaboro DEFAULT '',
    observaciones NVARCHAR(1000) NOT NULL CONSTRAINT DF_cotizaciones_observaciones DEFAULT '',
    subtotal DECIMAL(18,2) NOT NULL,
    importe_tasa16 DECIMAL(18,2) NOT NULL,
    importe_tasa0 DECIMAL(18,2) NOT NULL,
    iva16 DECIMAL(18,2) NOT NULL,
    total DECIMAL(18,2) NOT NULL,
    vendedor_id INT NOT NULL,
    created_at DATETIME2 NOT NULL,
    updated_at DATETIME2 NOT NULL,
    CONSTRAINT FK_cotizaciones_vendedor FOREIGN KEY (vendedor_id) REFERENCES dbo.usuarios (id)
  );

  CREATE UNIQUE INDEX UX_cotizaciones_folio ON dbo.cotizaciones (folio);
  CREATE INDEX IX_cotizaciones_vendedor ON dbo.cotizaciones (vendedor_id);
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'cotizacion_lineas' AND schema_id = SCHEMA_ID('dbo'))
BEGIN
  CREATE TABLE dbo.cotizacion_lineas (
    id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_cotizacion_lineas PRIMARY KEY,
    cotizacion_id INT NOT NULL,
    orden INT NOT NULL,
    codigo NVARCHAR(40) NOT NULL,
    descripcion NVARCHAR(300) NOT NULL,
    unidad NVARCHAR(20) NOT NULL CONSTRAINT DF_cotizacion_lineas_unidad DEFAULT '',
    cantidad DECIMAL(18,2) NOT NULL,
    tiempo_entrega NVARCHAR(120) NOT NULL CONSTRAINT DF_cotizacion_lineas_tiempo_entrega DEFAULT '',
    precio_unitario DECIMAL(18,2) NOT NULL,
    tasa_iva DECIMAL(5,2) NOT NULL,
    importe DECIMAL(18,2) NOT NULL,
    CONSTRAINT FK_cotizacion_lineas_cotizacion FOREIGN KEY (cotizacion_id)
      REFERENCES dbo.cotizaciones (id) ON DELETE CASCADE
  );

  CREATE INDEX IX_cotizacion_lineas_cotizacion ON dbo.cotizacion_lineas (cotizacion_id);
END
GO

IF COL_LENGTH('dbo.cotizacion_lineas', 'tiempo_entrega') IS NULL
BEGIN
  ALTER TABLE dbo.cotizacion_lineas ADD
    tiempo_entrega NVARCHAR(120) NOT NULL CONSTRAINT DF_cotizacion_lineas_tiempo_entrega DEFAULT '';
END
GO
