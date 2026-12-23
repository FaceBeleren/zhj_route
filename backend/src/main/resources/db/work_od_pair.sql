CREATE TABLE IF NOT EXISTS zhj_work_od_pair (
  pair_key VARCHAR(180) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  from_point_id VARCHAR(100) NULL,
  to_point_id VARCHAR(100) NULL,
  from_lng DOUBLE NOT NULL,
  from_lat DOUBLE NOT NULL,
  to_lng DOUBLE NOT NULL,
  to_lat DOUBLE NOT NULL,
  distance_m DOUBLE NOT NULL,
  duration_s DOUBLE NOT NULL,
  path_json MEDIUMTEXT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (pair_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='作业点百度有向道路缓存，按策略与坐标复用';
