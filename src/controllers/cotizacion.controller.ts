import type { Response } from "express";
import type { AuthedRequest } from "../middlewares/auth.middleware.js";
import type { CotizacionActor, CotizacionListQuery } from "../interfaces/cotizacion.interface.js";
import { buildCotizacionPdfBuffer } from "../services/cotizacion-pdf.service.js";
import { CotizacionService } from "../services/cotizacion.service.js";

type HttpError = Error & { status?: number };

export class CotizacionController {
  private readonly service = new CotizacionService();

  list = async (req: AuthedRequest, res: Response): Promise<void> => {
    const actor = this.actor(req, res);
    if (!actor) return;
    try {
      const page = Number(req.query.page);
      const pageSize = Number(req.query.pageSize);
      const vendedorId = Number(req.query.vendedorId);
      const vigencia = req.query.vigencia;
      const query: CotizacionListQuery = {
        page: Number.isFinite(page) ? page : 1,
        pageSize: Number.isFinite(pageSize) ? pageSize : 20,
        q: typeof req.query.q === "string" ? req.query.q : "",
        vigencia: vigencia === "vigente" || vigencia === "vencida" ? vigencia : "",
      };
      if (Number.isInteger(vendedorId) && vendedorId > 0) query.vendedorId = vendedorId;
      res.status(200).json(await this.service.findAll(actor, query));
    } catch (error) {
      this.handleError(res, error, "Error listando cotizaciones");
    }
  };

  getById = async (req: AuthedRequest, res: Response): Promise<void> => {
    const actor = this.actor(req, res);
    const id = this.id(req, res);
    if (!actor || !id) return;
    try {
      const cotizacion = await this.service.findById(actor, id);
      if (!cotizacion) {
        res.status(404).json({ message: "Cotización no encontrada" });
        return;
      }
      res.status(200).json(cotizacion);
    } catch (error) {
      this.handleError(res, error, "Error obteniendo cotización");
    }
  };

  getPdf = async (req: AuthedRequest, res: Response): Promise<void> => {
    const actor = this.actor(req, res);
    const id = this.id(req, res);
    if (!actor || !id) return;
    try {
      const cotizacion = await this.service.findById(actor, id);
      if (!cotizacion) {
        res.status(404).json({ message: "Cotización no encontrada" });
        return;
      }
      const pdf = await buildCotizacionPdfBuffer(cotizacion);
      const filename = `${cotizacion.folio || `cotizacion-${id}`}.pdf`;
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${filename}"`,
      );
      res.setHeader("Content-Length", String(pdf.length));
      res.status(200).send(pdf);
    } catch (error) {
      this.handleError(res, error, "Error generando PDF de cotización");
    }
  };

  create = async (req: AuthedRequest, res: Response): Promise<void> => {
    const actor = this.actor(req, res);
    if (!actor) return;
    try {
      res.status(201).json(await this.service.create(actor, req.body));
    } catch (error) {
      this.handleError(res, error, "Error creando cotización");
    }
  };

  update = async (req: AuthedRequest, res: Response): Promise<void> => {
    const actor = this.actor(req, res);
    const id = this.id(req, res);
    if (!actor || !id) return;
    try {
      const cotizacion = await this.service.update(actor, id, req.body);
      if (!cotizacion) {
        res.status(404).json({ message: "Cotización no encontrada" });
        return;
      }
      res.status(200).json(cotizacion);
    } catch (error) {
      this.handleError(res, error, "Error actualizando cotización");
    }
  };

  private actor(req: AuthedRequest, res: Response): CotizacionActor | null {
    if (!req.auth) {
      res.status(401).json({ message: "No autorizado" });
      return null;
    }
    return { id: req.auth.sub, rol: req.auth.rol };
  }

  private id(req: AuthedRequest, res: Response): number | null {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ message: "id inválido" });
      return null;
    }
    return id;
  }

  private handleError(res: Response, error: unknown, logMessage: string): void {
    const err = error as HttpError;
    if (err.status && err.status >= 400 && err.status < 500) {
      res.status(err.status).json({ message: err.message });
      return;
    }
    console.error(`${logMessage}:`, error);
    res.status(err.status === 503 ? 503 : 500).json({
      message: err.status === 503 ? err.message : "Error interno del servidor",
    });
  }
}
