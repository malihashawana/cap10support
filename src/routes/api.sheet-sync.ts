
import { createFileRoute } from "@tanstack/react-router";

const STATUSES = [
  "Open",
  "In Progress",
  "Resolved",
  "Closed",
];

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

async function isAuthorized(request: Request) {
  const secret = process.env.SHEET_SYNC_SECRET;
  const token = request.headers.get("Authorization");

  if (!secret || secret.length < 32 || !token) {
    return false;
  }

  const { timingSafeEqual } = await import("node:crypto");

  const expected = Buffer.from(`Bearer ${secret}`);
  const received = Buffer.from(token);

  return (
    expected.length === received.length &&
    timingSafeEqual(expected, received)
  );
}

async function callRPC(
  name: string,
  payload: Record<string, unknown> = {},
) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !key) {
    throw new Error("Supabase configuration missing");
  }

  const headers: Record<string, string> = {
    apikey: key,
    "Content-Type": "application/json",
  };

  if (!key.startsWith("sb_secret_")) {
    headers.Authorization = `Bearer ${key}`;
  }

  const response = await fetch(
    `${url.replace(/\/$/, "")}/rest/v1/rpc/${name}`,
    {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    },
  );

  if (!response.ok) {
    throw new Error("Database request failed");
  }

  return response.json();
}

export const Route = createFileRoute("/api/sheet-sync")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (!(await isAuthorized(request))) {
          return json(
            { success: false, error: "Unauthorized" },
            401,
          );
        }

        try {
          const tickets = await callRPC("sheet_get_tickets");

          return json({
            success: true,
            total: tickets.length,
            tickets,
          });
        } catch {
          return json(
            {
              success: false,
              error: "Unable to fetch tickets",
            },
            500,
          );
        }
      },

      POST: async ({ request }) => {
        if (!(await isAuthorized(request))) {
          return json(
            { success: false, error: "Unauthorized" },
            401,
          );
        }

        try {
          const body = await request.json();

          const ticketId = body.ticket_id;
          const status = body.status;
          const expectedUpdatedAt = body.updated_at;

          if (
            typeof ticketId !== "string" ||
            !/^CAP10-\d+$/.test(ticketId) ||
            !STATUSES.includes(status) ||
            typeof expectedUpdatedAt !== "string" ||
            !Number.isFinite(Date.parse(expectedUpdatedAt))
          ) {
            return json(
              {
                success: false,
                error: "Invalid ticket data",
              },
              400,
            );
          }

          const result = await callRPC(
            "sheet_update_status",
            {
              p_ticket_number: ticketId,
              p_status: status,
              p_expected_updated_at: expectedUpdatedAt,
            },
          );

          return json(result);
        } catch {
          return json(
            {
              success: false,
              error: "Update failed. Refresh before retrying.",
            },
            500,
          );
        }
      },
    },
  },
});
