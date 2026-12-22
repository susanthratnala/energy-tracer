import { useMemo } from "react";
import { RANGE_LABEL, computeKpis, filterRows, rangeStart } from "./selectors";
import { useWW } from "./store";

/** Readings and alerts for the building and date range chosen in the top bar. */
export function useView() {
  const { state, analyzed, latest } = useWW();
  return useMemo(() => {
    const from = rangeStart(state.range, latest);
    const rows = filterRows(analyzed, state.building, from);
    const alerts = filterRows(state.alerts, state.building, from);
    return {
      from,
      rows,
      alerts,
      kpis: computeKpis(rows, alerts),
      buildingLabel: state.building === "all" ? "All buildings" : state.building,
      rangeLabel: RANGE_LABEL[state.range],
    };
  }, [state.range, state.building, state.alerts, analyzed, latest]);
}
