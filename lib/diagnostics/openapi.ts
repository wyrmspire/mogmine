// OpenAPI fragment for GET /api/v1/diagnostics
export const diagnosticsPath = {
  get: {
    tags: ["Diagnostics"],
    summary: "Get diagnostics snapshot for authenticated owner",
    description: "Returns validation and health checks for the owner's journal.",
    responses: {
      "200": {
        description: "Diagnostics snapshot",
      },
      "401": {
        description: "Unauthorized",
      },
      "429": {
        description: "Rate limit exceeded",
      },
    },
  },
};
