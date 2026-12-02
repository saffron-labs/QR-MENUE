import { PlatformConsole } from "@/components/platform/PlatformConsole";

export const metadata = { title: "Platform · Saffron Labs", robots: { index: false, follow: false } };

export default function PlatformPage() {
  return <main className="min-h-dvh bg-[#fafaf7]"><PlatformConsole /></main>;
}
