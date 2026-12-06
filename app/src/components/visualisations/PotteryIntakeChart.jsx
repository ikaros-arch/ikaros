import React, { useEffect, useMemo, useState } from 'react';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { BarChart } from '@mui/x-charts/BarChart';
import { useTheme } from '@mui/material/styles';

import { makeRequest } from 'services/query';

/**
 * PotteryIntakeChart
 *
 * Stacked bar chart of pottery intake (weight per day, by fabric class)
 * for a single trench, drawn from `api.stats_bags_by_day`. Filters to
 * `bag_category=Pottery` and the last `days` days of `date_collected`.
 *
 * Props:
 *   trench : string  — trench title (matches stats_bags_by_day.trench)
 *   days   : number  — window length in days, default 14
 */
const PotteryIntakeChart = ({ trench, days = 14 }) => {
  const theme = useTheme();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!trench) return;
    setLoading(true);
    setError(null);
    const from = new Date();
    from.setDate(from.getDate() - days + 1);
    const fromStr = from.toISOString().slice(0, 10);
    const query =
      `stats_bags_by_day` +
      `?trench=eq.${encodeURIComponent(trench)}` +
      `&bag_category=eq.Pottery` +
      `&date_collected=gte.${fromStr}` +
      `&order=date_collected.asc`;

    makeRequest('get', query)
      .then((data) => setRows(Array.isArray(data) ? data : []))
      .catch((e) => setError(e.message || String(e)))
      .finally(() => setLoading(false));
  }, [trench, days]);

  // Aggregate to one stack per date_collected (the view may emit several
  // rows per day if split across origins or analysis dates).
  const byDay = useMemo(() => {
    const map = new Map();
    rows.forEach((r) => {
      const day = r.date_collected;
      if (!day) return;
      const acc = map.get(day) || { day, fine: 0, medium: 0, coarse: 0 };
      acc.fine   += Number(r.weight_fine_g)   || 0;
      acc.medium += Number(r.weight_medium_g) || 0;
      acc.coarse += Number(r.weight_coarse_g) || 0;
      map.set(day, acc);
    });
    return Array.from(map.values()).sort((a, b) => a.day.localeCompare(b.day));
  }, [rows]);

  if (!trench) {
    return <Typography variant="body2">Select a trench to see pottery intake.</Typography>;
  }
  if (loading) return <Typography variant="body2">Loading…</Typography>;
  if (error)   return <Typography variant="body2" color="error">Error: {error}</Typography>;
  if (byDay.length === 0) {
    return <Typography variant="body2">No pottery weight recorded in this window.</Typography>;
  }

  const xLabels = byDay.map((d) => d.day.slice(5)); // MM-DD

  return (
    <Box sx={{ width: '100%' }}>
      <Typography variant="subtitle2" gutterBottom>
        Pottery intake — last {days} days (g, by fabric class)
      </Typography>
      <BarChart
        height={260}
        xAxis={[{ scaleType: 'band', data: xLabels, label: 'Date collected' }]}
        yAxis={[{ label: 'Weight (g)' }]}
        series={[
          { data: byDay.map((d) => d.fine),   label: 'Fine',   stack: 'pottery', color: theme.palette.success.light },
          { data: byDay.map((d) => d.medium), label: 'Medium', stack: 'pottery', color: theme.palette.warning.light },
          { data: byDay.map((d) => d.coarse), label: 'Coarse', stack: 'pottery', color: theme.palette.info.light },
        ]}
        margin={{ left: 56, right: 16, top: 16, bottom: 56 }}
      />
    </Box>
  );
};

export default PotteryIntakeChart;
