CREATE TABLE IF NOT EXISTS zhj_work_library (
 id CHAR(36) PRIMARY KEY,
 source_hash CHAR(64) NOT NULL UNIQUE,
 unit_id VARCHAR(100) NOT NULL,
 route_id VARCHAR(100) NOT NULL,
 name VARCHAR(255) NOT NULL,
 target_name VARCHAR(255) NOT NULL,
 cars VARCHAR(1024) NOT NULL,
 date_start DATE NOT NULL,
 date_end DATE NOT NULL,
 created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 INDEX idx_work_target(unit_id,route_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS zhj_work_snapshot (
 library_id CHAR(36) PRIMARY KEY,
 payload LONGTEXT NOT NULL,
 FOREIGN KEY (library_id) REFERENCES zhj_work_library(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS zhj_work_point (
 id CHAR(36) PRIMARY KEY,
 library_id CHAR(36) NOT NULL,
 seq_no INT NOT NULL,
 source_json LONGTEXT NOT NULL,
 settings_json LONGTEXT NOT NULL,
 revision INT NOT NULL DEFAULT 1,
 UNIQUE KEY uk_library_seq(library_id,seq_no),
 FOREIGN KEY (library_id) REFERENCES zhj_work_library(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
