import { useEffect, useState } from "react";
import { useWW } from "./store";

/**
 * Fetches server-computed data when the Flask API is connected.
 * Returns null in offline fallback mode (or while loading / on error)
 * so pages render their local calculation seamlessly.
 */
export function useApiData<T>(fetcher: () => Promise<T>, deps: readonly unknown[]): T | null {
  const { backendMode } = useWW();
  const [data, setData] = useState<T | null>(null);

  useEffect(() => {
    if (backendMode !== "api") {
      setData(null);
      return;
    }
    let active = true;
    fetcher()
      .then((result) => {
        if (active) setData(result);
      })
      .catch(() => {
        if (active) setData(null);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backendMode, ...deps]);

  return data;
}
