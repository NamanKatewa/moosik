"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

export default function TransferRedirectPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace("/settings?tab=sync");
  }, [router]);
  return null;
}
