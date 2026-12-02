import { notFound } from "next/navigation";
import { PosApp } from "@/components/pos/PosApp";
import { getRestaurantBySlug } from "@/lib/menu";

export const dynamic = "force-dynamic";
export const metadata = { title: "Counter", robots: { index: false, follow: false } };

export default async function PosPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const restaurant = await getRestaurantBySlug(slug);
  if (!restaurant) notFound();
  return <PosApp slug={slug} restaurantName={restaurant.name} />;
}
