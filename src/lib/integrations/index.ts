// Delivery-app order intake. Each provider adapter turns that provider's webhook body into our NormalizedOrder,
// which the database function ingest_external_order validates, prices from our menu and turns into a bill + KOT.
//
// Only the "generic" format is implemented. Zomato and Swiggy share their order APIs with approved POS partners
// (or through middleware such as UrbanPiper); when we have their documentation, add an adapter here that maps their
// payload to NormalizedOrder. Do not guess their field names.

import { z } from "zod";

export const NormalizedOrder = z.object({
  externalId: z.string().min(1).max(60),
  kind: z.enum(["delivery", "takeaway"]).default("delivery"),
  customerName: z.string().max(60).optional(),
  customerPhone: z.string().max(20).optional(),
  address: z.string().max(300).optional(),
  notes: z.string().max(300).optional(),
  items: z.array(z.object({
    itemId: z.string().uuid().optional(),
    name: z.string().max(120).optional(),
    qty: z.number().int().min(1).max(20),
    optionIds: z.array(z.string().uuid()).max(30).optional(),
    notes: z.string().max(200).optional(),
  }).refine((i) => i.itemId || i.name, "each item needs itemId or name")).min(1).max(40),
  prepaid: z.object({ amountPaise: z.number().int().positive(), reference: z.string().max(80).optional() }).optional(),
});
export type NormalizedOrder = z.infer<typeof NormalizedOrder>;

export const PROVIDERS = ["zomato", "swiggy", "other"] as const;
export type Provider = (typeof PROVIDERS)[number];

type Adapter = (body: unknown) => NormalizedOrder;

/** Our own documented format (see README, "Delivery apps"). Middleware can be configured to send this. */
const generic: Adapter = (body) => NormalizedOrder.parse(body);

export const adapters: Record<Provider, Adapter> = {
  zomato: generic,
  swiggy: generic,
  other: generic,
};
