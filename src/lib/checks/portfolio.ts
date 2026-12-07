import { urls } from "../config";
import type { CheckResult } from "../types";
import { base, checkWebsite } from "./helpers";

/** Portfolio: static React/Vite site on Netlify. No backend, so uptime is the whole story. */
export async function checkPortfolio(): Promise<CheckResult[]> {
  return [await checkWebsite(base("portfolio", "web", "Website (Netlify)", "frontend"), urls.portfolioWeb)];
}
