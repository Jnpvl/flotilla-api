-- Backorder de pedidos comerciales (equivale a DB_SYNC para producción).
-- Idempotente: se puede ejecutar más de una vez.

IF OBJECT_ID('dbo.pedido_comercial_backorders', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.pedido_comercial_backorders (
    id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_pedido_comercial_backorders PRIMARY KEY,
    pedido_id INT NOT NULL,
    codigo NVARCHAR(40) NOT NULL,
    nombre NVARCHAR(300) NOT NULL,
    cantidad_solicitada INT NOT NULL,
    cantidad_negada INT NOT NULL,
    existencia INT NOT NULL,
    created_at DATETIME2 NOT NULL,
    CONSTRAINT FK_pedido_comercial_backorders_pedido
      FOREIGN KEY (pedido_id) REFERENCES dbo.pedidos_comerciales (id) ON DELETE CASCADE
  );
  CREATE INDEX IX_pedido_comercial_backorders_pedido
    ON dbo.pedido_comercial_backorders (pedido_id);
END
GO

IF COL_LENGTH('dbo.pedido_comercial_backorders', 'disponible_at') IS NULL
  ALTER TABLE dbo.pedido_comercial_backorders ADD disponible_at DATETIME2 NULL;
GO

IF COL_LENGTH('dbo.pedido_comercial_backorders', 'contactado_at') IS NULL
  ALTER TABLE dbo.pedido_comercial_backorders ADD contactado_at DATETIME2 NULL;
GO
