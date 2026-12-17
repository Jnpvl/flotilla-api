import { Router } from "express";
import { PedidoComercialController } from "../controllers/pedido-comercial.controller.js";
import { RolUsuario } from "../constants/rol.enum.js";
import { requireAuth, requireRoles } from "../middlewares/auth.middleware.js";

const pedidoComercialRouter = Router();
const controller = new PedidoComercialController();

pedidoComercialRouter.use(requireAuth);

pedidoComercialRouter.get("/", controller.list);
pedidoComercialRouter.get(
  "/existencias-disponibles",
  controller.existenciasDisponibles,
);
pedidoComercialRouter.get(
  "/backorders/resumen",
  requireRoles(RolUsuario.ADMIN),
  controller.backordersResumen,
);
pedidoComercialRouter.get("/backorders/avisos", controller.backordersAvisos);
pedidoComercialRouter.patch(
  "/backorders/:id/disponible",
  requireRoles(RolUsuario.ADMIN),
  controller.backorderDisponible,
);
pedidoComercialRouter.patch(
  "/backorders/:id/contactado",
  controller.backorderContactado,
);
pedidoComercialRouter.get("/:id", controller.getById);
pedidoComercialRouter.post("/", controller.create);
pedidoComercialRouter.put("/:id", controller.update);
pedidoComercialRouter.delete("/:id", controller.remove);

export default pedidoComercialRouter;
