"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

export default function PlaylistsRedirectPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace("/settings?tab=clean");
  }, [router]);
  return null;
}
