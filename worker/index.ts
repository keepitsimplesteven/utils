import bill, { type AppEnv } from "./bill-splitter.ts";
export { Split, Registry } from "./bill-splitter.ts";

export default {
  async fetch(req: Request, env: AppEnv) {
    const { pathname } = new URL(req.url);
    if (pathname.startsWith("/bill-splitter/api/")) return bill.fetch(req, env);
    // A split link is a page route. Serve the app shell; its script reads the id from the URL.
    if (/^\/bill-splitter\/s\/[a-z0-9]{12}$/.test(pathname)) {
      return env.ASSETS.fetch(new Request(new URL("/bill-splitter/", req.url), req));
    }
    return env.ASSETS.fetch(req);
  },
};
