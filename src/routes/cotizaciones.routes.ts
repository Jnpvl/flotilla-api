import { Router } from "express";
import { RolUsuario } from "../constants/rol.enum.js";
import { CotizacionController } from "../controllers/cotizacion.controller.js";
import { requireAuth, requireRoles } from "../middlewares/auth.middleware.js";

const cotizacionRouter = Router();
const controller = new CotizacionController();

cotizacionRouter.use(requireAuth);
cotizacionRouter.use(requireRoles(RolUsuario.ADMIN, RolUsuario.VENDEDOR));

cotizacionRouter.get("/", controller.list);
cotizacionRouter.get("/:id/pdf", controller.getPdf);
cotizacionRouter.get("/:id", controller.getById);
cotizacionRouter.post("/", controller.create);
cotizacionRouter.put("/:id", controller.update);

export default cotizacionRouter;
