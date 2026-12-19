/** Client helpers shared by the records pages. */

const LABELS: Record<string, string> = {
  ACTIVE: "Active",
  INACTIVE: "Inactive",
  WITHDRAWN: "Withdrawn",
  TRANSFERRED: "Transferred",
  GRADUATED: "Graduated",
  ON_LEAVE: "On leave",
  SEPARATED: "Separated",
};

export function statusLabel(status: string) {
  return LABELS[status] ?? status;
}

/** Read an API error body: a message string or a list of zod issues. */
export async function apiError(res: Response): Promise<string> {
  try {
    const body = await res.json();
    if (typeof body.error === "string") return body.error;
    if (Array.isArray(body.error)) {
      return body.error
        .map((i: { path?: (string | number)[]; message: string }) =>
          i.path?.length ? `${i.path.join(".")}: ${i.message}` : i.message
        )
        .join("; ");
    }
  } catch {
    // fall through
  }
  if (res.status === 401 || res.status === 403) return "You need an admin account to do this.";
  return "Something went wrong. Refresh and try again.";
}
