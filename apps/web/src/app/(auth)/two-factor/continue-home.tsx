"use client";
import { TwoFactorSetup } from "@/components/two-factor-setup";

export function ContinueHome({ required }: { required: boolean }) {
  return <TwoFactorSetup enabled={false} required={required} onDone={() => (window.location.href = "/")} />;
}
