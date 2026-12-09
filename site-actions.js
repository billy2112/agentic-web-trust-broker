import { App } from "./script.js";

class SiteActions {
  static registerActions(actions) {
    actions.register(SiteActions.runConformanceCheckAction());
    actions.register(SiteActions.getLastReportAction());
    actions.register(SiteActions.focusCheckAction());
    actions.register(SiteActions.listSeedSitesAction());
    actions.register(SiteActions.submitAttestationAction());
    actions.register(SiteActions.getAttestationsAction());
    actions.register(SiteActions.getScoreAction());
    actions.register(SiteActions.getTrustSummaryAction());
    actions.register(SiteActions.setBackendUrlAction());
  }

  static runConformanceCheckAction() {
    return {
      name: "run_conformance_check",
      description: "Run the deterministic conformance check on an open agentic website URL. Returns a structured report with ~25 checks (HTTPS, manifest, network, CORS, agent definitions, secrets, delegation). Call this first when asked to evaluate a site.",
      effect: "write",
      inputSchema: { type: "object", additionalProperties: false, required: ["url"], properties: { url: { type: "string", description: "Site or network URL to check." } } },
      execute: (args) => App.page.runConformanceCheck(args.url),
    };
  }
  static getLastReportAction() {
    return {
      name: "get_last_report",
      description: "Return the most recent conformance report computed on this page.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => App.page.getLastReport(),
    };
  }
  static focusCheckAction() {
    return {
      name: "focus_check",
      description: "Focus/highlight a specific check id in the report on the page.",
      effect: "write",
      inputSchema: { type: "object", additionalProperties: false, required: ["checkId"], properties: { checkId: { type: "string" } } },
      execute: (args) => App.page.focusCheck(args.checkId),
    };
  }
  static listSeedSitesAction() {
    return {
      name: "list_seed_sites",
      description: "List the curated seed agentic sites bundled with this broker.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => App.page.listSeedSites(),
    };
  }
  static submitAttestationAction() {
    return {
      name: "submit_attestation",
      description: "Submit a signed community attestation (positive/negative) about a site. Irreversible: visitor confirms.",
      effect: "irreversible",
      inputSchema: {
        type: "object", additionalProperties: false, required: ["siteUrl", "verdict"],
        properties: {
          siteUrl: { type: "string", description: "Site URL being attested." },
          verdict: { type: "string", enum: ["positive", "negative"] },
          evidence: { type: "string", description: "What was checked." },
        },
      },
      execute: (args) => App.page.submitAttestation(args),
    };
  }
  static getAttestationsAction() {
    return {
      name: "get_attestations",
      description: "Fetch community attestations for a site.",
      effect: "read",
      inputSchema: { type: "object", additionalProperties: false, required: ["siteUrl"], properties: { siteUrl: { type: "string" } } },
      execute: (args) => App.page.getAttestations(args.siteUrl),
    };
  }
  static getScoreAction() {
    return {
      name: "get_score",
      description: "Compute the trust score (0-100) for a site from verification + attestations.",
      effect: "read",
      inputSchema: { type: "object", additionalProperties: false, required: ["siteUrl"], properties: { siteUrl: { type: "string" } } },
      execute: (args) => App.page.getScore(args.siteUrl),
    };
  }
  static getTrustSummaryAction() {
    return {
      name: "get_trust_summary",
      description: "Run conformance check + fetch attestations + compute trust score for a site in one call. Use for a full trust report.",
      effect: "write",
      inputSchema: { type: "object", additionalProperties: false, required: ["siteUrl"], properties: { siteUrl: { type: "string" } } },
      execute: (args) => App.page.getTrustSummary(args.siteUrl),
    };
  }
  static setBackendUrlAction() {
    return {
      name: "set_backend_url",
      description: "Set the backend API URL used for shared attestations/scores.",
      effect: "write",
      inputSchema: { type: "object", additionalProperties: false, required: ["url"], properties: { url: { type: "string" } } },
      execute: (args) => App.page.setBackendUrl(args.url),
    };
  }
}

export const registerActions = SiteActions.registerActions;
