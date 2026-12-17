import type { Response } from "express";
import { AppDataSource } from "../config/database.js";
import { RolUsuario } from "../constants/rol.enum.js";
import { Usuario } from "../entities/usuario.entity.js";
import type { AuthedRequest } from "../middlewares/auth.middleware.js";
import { CatalogoService } from "../services/catalogo.service.js";

type HttpError = Error & { status?: number };

export class CatalogoController {
  private readonly service = new CatalogoService();
  private readonly usuarioRepo = AppDataSource.getRepository(Usuario);

  searchClientes = async (req: AuthedRequest, res: Response): Promise<void> => {
    try {
      const q = typeof req.query.q === "string" ? req.query.q : "";
      const limit = Number(req.query.limit);

      let agenteId: number | undefined;
      if (req.auth?.rol === RolUsuario.VENDEDOR) {
        const usuario = await this.usuarioRepo.findOne({
          where: { id: req.auth.sub },
        });
        const linked = usuario?.agenteContpaqId ?? null;
        if (!linked || linked <= 0) {
          res.status(400).json({
            message:
              "Tu usuario vendedor no tiene agente Contpaq vinculado. Pide a un admin que lo configure.",
          });
          return;
        }
        agenteId = linked;
      } else {
        const agenteIdRaw = Number(req.query.agenteId);
        if (Number.isInteger(agenteIdRaw) && agenteIdRaw > 0) {
          agenteId = agenteIdRaw;
        }
      }

      const items = await this.service.searchClientes(
        q,
        Number.isFinite(limit) ? limit : 8,
        agenteId,
      );
      res.status(200).json({ items });
    } catch (error) {
      const err = error as HttpError;
      console.error("Error buscando clientes:", error);
      res.status(err.status ?? 500).json({
        message: err.status === 503 ? err.message : "Error interno del servidor",
      });
    }
  };

  /**
   * Vendedor: agente Contpaq vinculado (obligatorio). Otros roles: sin filtro.
   * Devuelve `false` si ya respondió 400.
   */
  private async resolveAgenteFilter(
    req: AuthedRequest,
    res: Response,
  ): Promise<number | undefined | false> {
    if (req.auth?.rol !== RolUsuario.VENDEDOR) return undefined;
    const usuario = await this.usuarioRepo.findOne({
      where: { id: req.auth.sub },
    });
    const linked = usuario?.agenteContpaqId ?? null;
    if (!linked || linked <= 0) {
      res.status(400).json({
        message:
          "Tu usuario vendedor no tiene agente Contpaq vinculado. Pide a un admin que lo configure.",
      });
      return false;
    }
    return linked;
  }

  getCliente = async (req: AuthedRequest, res: Response): Promise<void> => {
    const codigo = String(req.params.codigo ?? "").trim();
    if (!codigo) {
      res.status(400).json({ message: "Código de cliente inválido" });
      return;
    }

    try {
      const agenteId = await this.resolveAgenteFilter(req, res);
      if (agenteId === false) return;

      const cliente = await this.service.getClienteDetalle(codigo, agenteId);
      if (!cliente) {
        res.status(404).json({ message: "Cliente no encontrado" });
        return;
      }
      res.status(200).json(cliente);
    } catch (error) {
      const err = error as HttpError;
      console.error("Error obteniendo cliente:", error);
      res.status(err.status ?? 500).json({
        message: err.status === 503 ? err.message : "Error interno del servidor",
      });
    }
  };

  /**
   * Precio según la lista del cliente (`clienteCodigo`) o la indicada en
   * `lista` (1–10); por omisión, lista 1.
   */
  getProducto = async (req: AuthedRequest, res: Response): Promise<void> => {
    const codigo = String(req.params.codigo ?? "").trim();
    if (!codigo) {
      res.status(400).json({ message: "Código de producto inválido" });
      return;
    }

    try {
      let lista = 1;
      const clienteCodigo =
        typeof req.query.clienteCodigo === "string"
          ? req.query.clienteCodigo.trim()
          : "";

      if (clienteCodigo) {
        const agenteId = await this.resolveAgenteFilter(req, res);
        if (agenteId === false) return;
        const cliente = await this.service.getClienteDetalle(
          clienteCodigo,
          agenteId,
        );
        if (!cliente) {
          res.status(404).json({ message: "Cliente no encontrado" });
          return;
        }
        lista = cliente.listaPrecio;
      } else if (req.query.lista !== undefined) {
        const listaRaw = Number(req.query.lista);
        if (!Number.isInteger(listaRaw) || listaRaw < 1 || listaRaw > 10) {
          res.status(400).json({ message: "lista debe ser un entero de 1 a 10" });
          return;
        }
        lista = listaRaw;
      }

      const producto = await this.service.getProductoDetalle(codigo, lista);
      if (!producto) {
        res.status(404).json({ message: "Producto no encontrado" });
        return;
      }
      res.status(200).json(producto);
    } catch (error) {
      const err = error as HttpError;
      console.error("Error obteniendo producto:", error);
      res.status(err.status ?? 500).json({
        message: err.status === 503 ? err.message : "Error interno del servidor",
      });
    }
  };

  searchProductos = async (req: AuthedRequest, res: Response): Promise<void> => {
    try {
      const q = typeof req.query.q === "string" ? req.query.q : "";
      const limit = Number(req.query.limit);
      const items = await this.service.searchProductos(
        q,
        Number.isFinite(limit) ? limit : 8,
      );
      res.status(200).json({ items });
    } catch (error) {
      const err = error as HttpError;
      console.error("Error buscando productos:", error);
      res.status(err.status ?? 500).json({
        message: err.status === 503 ? err.message : "Error interno del servidor",
      });
    }
  };

  lookupFactura = async (req: AuthedRequest, res: Response): Promise<void> => {
    const folio = Number(req.query.folio);
    if (!Number.isInteger(folio) || folio <= 0) {
      res.status(400).json({ message: "Número de factura inválido" });
      return;
    }

    try {
      const items = await this.service.findFacturasByFolio(folio);
      if (items.length === 0) {
        res.status(404).json({
          message: `No hay una factura timbrada con el folio ${folio}`,
        });
        return;
      }
      res.status(200).json({ items });
    } catch (error) {
      const err = error as HttpError;
      console.error("Error buscando factura:", error);
      res.status(err.status ?? 500).json({
        message: err.status === 503 ? err.message : "Error interno del servidor",
      });
    }
  };

  listAgentes = async (_req: AuthedRequest, res: Response): Promise<void> => {
    try {
      const items = await this.service.listAgentes();
      res.status(200).json({ items });
    } catch (error) {
      const err = error as HttpError;
      console.error("Error listando agentes:", error);
      res.status(err.status ?? 500).json({
        message: err.status === 503 ? err.message : "Error interno del servidor",
      });
    }
  };
}
