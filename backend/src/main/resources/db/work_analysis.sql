-- 增量建表，不改动原点位、建库快照或道路缓存
CREATE TABLE IF NOT EXISTS zhj_work_analysis (
 id CHAR(64) PRIMARY KEY,
 unit_id VARCHAR(100) NOT NULL, route_id VARCHAR(100) NOT NULL,
 cars VARCHAR(1024) NOT NULL, date_start DATE NOT NULL, date_end DATE NOT NULL,
 INDEX idx_analysis_route(unit_id,route_id,date_start)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS zhj_work_analysis_version (
 kind VARCHAR(12) NOT NULL, version_id VARCHAR(100) NOT NULL,
 analysis_id CHAR(64) NOT NULL, saved_ms BIGINT NOT NULL,
 meta TEXT NOT NULL, payload LONGTEXT NOT NULL,
 PRIMARY KEY(kind,version_id), INDEX idx_work_versions(analysis_id,saved_ms),
 FOREIGN KEY(analysis_id) REFERENCES zhj_work_analysis(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS zhj_work_optimization (
 id CHAR(64) PRIMARY KEY, pairs LONGTEXT NOT NULL, state VARCHAR(16) NOT NULL,
 total INT NOT NULL, reused INT NOT NULL DEFAULT 0, done INT NOT NULL DEFAULT 0,
 failed INT NOT NULL DEFAULT 0, updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
