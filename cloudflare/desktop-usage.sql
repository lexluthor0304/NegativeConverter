SELECT
  index1 AS eventType,
  blob1 AS platform,
  blob2 AS channel,
  blob3 AS appVersion,
  COUNT(*) AS eventCount
FROM events.analyticsEngine.nc_desktop_usage
WHERE accountTag = '<ACCOUNT_TAG>'
  AND timestamp >= NOW() - INTERVAL '7' DAY
GROUP BY index1, blob1, blob2, blob3
ORDER BY eventCount DESC
