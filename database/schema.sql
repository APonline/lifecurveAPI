CREATE TABLE games (
    id INT AUTO_INCREMENT PRIMARY KEY,
    public_code VARCHAR(12) NOT NULL UNIQUE,
    title VARCHAR(255) DEFAULT NULL,
    play_mode ENUM('local', 'solo', 'host') NOT NULL DEFAULT 'local',
    data_mode ENUM('fun', 'serious') NOT NULL DEFAULT 'fun',
    status ENUM('setup', 'active', 'complete', 'abandoned') NOT NULL DEFAULT 'setup',
    current_turn INT NOT NULL DEFAULT 0,
    max_turns INT NOT NULL DEFAULT 50,
    current_player_id INT DEFAULT NULL,
    state_json JSON NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    completed_at DATETIME DEFAULT NULL
);

CREATE TABLE game_players (
    id INT AUTO_INCREMENT PRIMARY KEY,
    game_id INT NOT NULL,
    player_slot INT NOT NULL,
    name VARCHAR(120) NOT NULL,
    stance_key ENUM('FL', 'L', 'C', 'R', 'FR') NOT NULL,
    is_ai TINYINT(1) NOT NULL DEFAULT 0,
    join_token VARCHAR(64) DEFAULT NULL,
    final_score INT DEFAULT 0,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uniq_game_slot (game_id, player_slot),
    FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE CASCADE
);

CREATE TABLE game_turns (
    id INT AUTO_INCREMENT PRIMARY KEY,
    game_id INT NOT NULL,
    turn_number INT NOT NULL,
    player_id INT DEFAULT NULL,
    card_title VARCHAR(255) DEFAULT NULL,
    card_category VARCHAR(50) DEFAULT NULL,
    result_label VARCHAR(255) DEFAULT NULL,
    individual_delta INT DEFAULT 0,
    community_delta INT DEFAULT 0,
    scores_json JSON DEFAULT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE CASCADE
);

CREATE TABLE game_votes (
    id INT AUTO_INCREMENT PRIMARY KEY,
    game_id INT NOT NULL,
    turn_id INT DEFAULT NULL,
    player_id INT NOT NULL,
    choice VARCHAR(50) NOT NULL,
    is_owner_suggestion TINYINT(1) NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE CASCADE,
    FOREIGN KEY (turn_id) REFERENCES game_turns(id) ON DELETE CASCADE,
    FOREIGN KEY (player_id) REFERENCES game_players(id) ON DELETE CASCADE
);

CREATE TABLE game_results (
    id INT AUTO_INCREMENT PRIMARY KEY,
    game_id INT NOT NULL UNIQUE,
    winning_stance_key ENUM('FL', 'L', 'C', 'R', 'FR') NOT NULL,
    final_scores_json JSON NOT NULL,
    summary_json JSON DEFAULT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE CASCADE
);

CREATE TABLE global_card_stats (
    id INT AUTO_INCREMENT PRIMARY KEY,
    card_title VARCHAR(255) NOT NULL,
    card_category VARCHAR(50) NOT NULL,
    times_seen INT NOT NULL DEFAULT 0,
    times_passed INT NOT NULL DEFAULT 0,
    times_rejected INT NOT NULL DEFAULT 0,
    total_individual_delta INT NOT NULL DEFAULT 0,
    total_community_delta INT NOT NULL DEFAULT 0,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uniq_card (card_title, card_category)
);

CREATE TABLE global_faction_stats (
    stance_key ENUM('FL', 'L', 'C', 'R', 'FR') PRIMARY KEY,
    games_played INT NOT NULL DEFAULT 0,
    games_won INT NOT NULL DEFAULT 0,
    total_score INT NOT NULL DEFAULT 0,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

INSERT IGNORE INTO global_faction_stats (stance_key) VALUES ('FL'), ('L'), ('C'), ('R'), ('FR');
