-- The training battles played before the count began (2026-12-10), estimated once from the charts kept in the saves
-- (lite_networks.save.history, a line per generation): each line's battles are its save's battles per generation, plus
-- its evaluation's maps when it was judged that generation (a line with "judged" shows an earlier one's). Saves of the
-- same training carry the same lines: a line is counted once (its generation and its two rewards, exact floats, tell it
-- apart from another training's). A row with no person: the count before it began.
INSERT INTO "training_battles" ("user_id", "day", "battles")
SELECT NULL, current_date, coalesce(sum("lines"."battles"), 0)
FROM (
  SELECT DISTINCT ON ("line"->>'generation', "line"->>'meanReward', "line"->>'evalReward')
    coalesce(("lite_networks"."save"->'config'->>'population')::bigint, 0)
      + CASE WHEN "line" ? 'judged' THEN 0 ELSE coalesce(("line"->>'maps')::bigint, 0) END AS "battles"
  FROM "lite_networks",
    jsonb_array_elements(CASE WHEN jsonb_typeof("lite_networks"."save"->'history') = 'array' THEN "lite_networks"."save"->'history' ELSE '[]'::jsonb END) AS "line"
) AS "lines";
