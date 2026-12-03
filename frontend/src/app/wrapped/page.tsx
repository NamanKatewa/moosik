"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

export default function WrappedRedirectPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace("/settings?tab=wrapped");
  }, [router]);
  return null;
}
