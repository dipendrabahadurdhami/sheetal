// @sheetal/app-hotel/backend: what the rest of the repo imports from the Hotel app's server code (re-exports only; nothing runs on import).
export { hotelRoutes, type HotelRoutesOptions } from "./routes.js";
export { publicStayRoutes, payTo, type PublicStayOptions } from "./public.routes.js";
export { bookingCode, folioOf } from "./presenter.js";
