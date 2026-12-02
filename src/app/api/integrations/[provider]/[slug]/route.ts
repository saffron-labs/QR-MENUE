import { adapters, PROVIDERS, type Provider } from "@/lib/integrations";
import { getSupabase } from "@/lib/supabase";

/**
 * Webhook for delivery-app orders: POST /api/integrations/<provider>/<restaurant-slug>
 * Header x-integration-key: the key from Admin → Delivery apps. Body: see src/lib/integrations.
 * The key is checked inside the database (hashed), so this route only needs the public key.
 */
export async function POST(request: Request, { params }: { params: Promise<{ provider: string; slug: string }> }) {
  const { provider, slug } = await params;
  if (!PROVIDERS.includes(provider as Provider)) return Response.json({ error: "unknown provider" }, { status: 404 });
  const key = request.headers.get("x-integration-key");
  if (!key) return Response.json({ error: "missing x-integration-key" }, { status: 401 });

  let order;
  try {
    order = adapters[provider as Provider](await request.json());
  } catch (e) {
    return Response.json({ error: "invalid order", detail: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }

  const { data, error } = await getSupabase().rpc("ingest_external_order", { p_slug: slug, p_provider: provider, p_secret: key, p_order: order });
  if (error) return Response.json({ error: error.message }, { status: 422 });
  const res = data as { error?: string; ok?: boolean; duplicate?: boolean; orderNumber?: number; sessionId?: string };
  if (res.error) {
    const status = res.error === "unauthorized" ? 401 : res.error === "unknown_restaurant" ? 404 : res.error === "disabled" ? 403 : 422;
    return Response.json(res, { status });
  }
  return Response.json({ ok: true, duplicate: !!res.duplicate, orderNumber: res.orderNumber ?? null, billId: res.sessionId });
}
