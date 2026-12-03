"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

export default function StudioRedirectPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace("/settings?tab=studio");
  }, [router]);
  return null;
}
