<?php
class GameRepository
{
    private PDO $db;

    public function __construct()
    {
        $this->db = Database::getConnection();
    }

    public function createGame(array $data): array
    {
        $publicCode = $this->generatePublicCode();
        $hostToken = bin2hex(random_bytes(32));
        $state = $data['state'] ?? [];
        $state['__hostTokenHash'] = hash('sha256', $hostToken);
        $players = $data['players'] ?? ($state['players'] ?? []);

        $stmt = $this->db->prepare('
            INSERT INTO games (
                public_code,
                title,
                play_mode,
                data_mode,
                status,
                current_turn,
                max_turns,
                state_json
            ) VALUES (
                :public_code,
                :title,
                :play_mode,
                :data_mode,
                :status,
                :current_turn,
                :max_turns,
                :state_json
            )
        ');

        $stmt->execute([
            ':public_code' => $publicCode,
            ':title' => $data['title'] ?? 'LifeCurve Game',
            ':play_mode' => $data['play_mode'] ?? 'local',
            ':data_mode' => $data['data_mode'] ?? 'fun',
            ':status' => 'setup',
            ':current_turn' => (int)($state['turn'] ?? 0),
            ':max_turns' => (int)($data['max_turns'] ?? $state['maxTurns'] ?? 50),
            ':state_json' => json_encode($state, JSON_UNESCAPED_SLASHES),
        ]);

        $gameId = (int)$this->db->lastInsertId();
        $this->syncPlayers($gameId, $players);

        return [
            'game' => $this->sanitizeGame($this->findByCode($publicCode)),
            'host_token' => $hostToken,
        ];
    }

    public function saveGame(string $publicCode, array $data, ?string $hostToken = null): array
    {
        $existing = $this->findByCode($publicCode);

        if (!$existing) {
            throw new RuntimeException('Game not found.');
        }

        $existingState = $existing['state'] ?? [];
        $this->assertHostToken($existingState, $hostToken);

        $state = $data['state'] ?? [];
        if (!empty($existingState['__hostTokenHash'])) {
            $state['__hostTokenHash'] = $existingState['__hostTokenHash'];
        }
        $players = $data['players'] ?? ($state['players'] ?? []);
        $currentPlayerId = null;
        $currentIndex = (int)($state['currentPlayerIndex'] ?? 0);
        if (isset($players[$currentIndex]['id'])) {
            $currentPlayerId = (int)$players[$currentIndex]['id'];
        }

        $stmt = $this->db->prepare('
            UPDATE games
            SET
                play_mode = :play_mode,
                data_mode = :data_mode,
                status = :status,
                current_turn = :current_turn,
                current_player_id = :current_player_id,
                max_turns = :max_turns,
                state_json = :state_json,
                updated_at = CURRENT_TIMESTAMP
            WHERE public_code = :public_code
        ');

        $stmt->execute([
            ':public_code' => $publicCode,
            ':play_mode' => $data['play_mode'] ?? $existing['play_mode'],
            ':data_mode' => $data['data_mode'] ?? $existing['data_mode'],
            ':status' => $data['status'] ?? 'active',
            ':current_turn' => (int)($state['turn'] ?? $existing['current_turn']),
            ':current_player_id' => $currentPlayerId,
            ':max_turns' => (int)($data['max_turns'] ?? $existing['max_turns']),
            ':state_json' => json_encode($state, JSON_UNESCAPED_SLASHES),
        ]);

        $this->syncPlayers((int)$existing['id'], $players);

        return $this->sanitizeGame($this->findByCode($publicCode));
    }

    public function finishGame(string $publicCode, array $data, ?string $hostToken = null): array
    {
        $game = $this->findByCode($publicCode);

        if (!$game) {
            throw new RuntimeException('Game not found.');
        }

        $storedState = $game['state'] ?? [];
        $this->assertHostToken($storedState, $hostToken);

        $state = $data['state'] ?? $storedState;
        if (!empty($storedState['__hostTokenHash'])) {
            $state['__hostTokenHash'] = $storedState['__hostTokenHash'];
        }
        $winningStance = $data['winning_stance_key'] ?? $this->detectWinningStance($state);
        $finalScores = $data['final_scores'] ?? ($state['teamScores'] ?? []);
        $summary = $data['summary'] ?? [];

        $this->db->beginTransaction();

        try {
            $alreadyRecordedStmt = $this->db->prepare('SELECT id FROM game_results WHERE game_id = :game_id LIMIT 1');
            $alreadyRecordedStmt->execute([':game_id' => $game['id']]);
            $alreadyRecorded = (bool)$alreadyRecordedStmt->fetchColumn();

            $stmt = $this->db->prepare('
                UPDATE games
                SET status = "complete", state_json = :state_json,
                    completed_at = COALESCE(completed_at, CURRENT_TIMESTAMP),
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = :game_id
            ');
            $stmt->execute([
                ':game_id' => $game['id'],
                ':state_json' => json_encode($state, JSON_UNESCAPED_SLASHES),
            ]);

            $stmt = $this->db->prepare('
                INSERT INTO game_results (game_id, winning_stance_key, final_scores_json, summary_json)
                VALUES (:game_id, :winning_stance_key, :final_scores_json, :summary_json)
                ON DUPLICATE KEY UPDATE
                    winning_stance_key = VALUES(winning_stance_key),
                    final_scores_json = VALUES(final_scores_json),
                    summary_json = VALUES(summary_json)
            ');
            $stmt->execute([
                ':game_id' => $game['id'],
                ':winning_stance_key' => $winningStance,
                ':final_scores_json' => json_encode($finalScores, JSON_UNESCAPED_SLASHES),
                ':summary_json' => json_encode($summary, JSON_UNESCAPED_SLASHES),
            ]);

            if (!$alreadyRecorded) {
                $this->incrementFactionStats($winningStance, $finalScores);
                $this->recordCompletedGameDetails((int)$game['id'], $state);
            }

            $this->db->commit();
        } catch (Throwable $error) {
            $this->db->rollBack();
            throw $error;
        }

        return $this->sanitizeGame($this->findByCode($publicCode));
    }

    public function findByCode(string $publicCode): ?array
    {
        $stmt = $this->db->prepare('SELECT * FROM games WHERE public_code = :public_code LIMIT 1');
        $stmt->execute([':public_code' => strtoupper(trim($publicCode))]);
        $game = $stmt->fetch();

        if (!$game) {
            return null;
        }

        $stmt = $this->db->prepare('SELECT * FROM game_players WHERE game_id = :game_id ORDER BY player_slot ASC');
        $stmt->execute([':game_id' => $game['id']]);
        $game['players'] = $stmt->fetchAll();
        $game['state'] = json_decode($game['state_json'], true) ?: [];

        return $game;
    }

    public function sanitizeGame(?array $game): ?array
    {
        if (!$game) return null;

        unset($game['state_json']);
        if (isset($game['state']) && is_array($game['state'])) {
            unset($game['state']['__hostTokenHash']);
        }

        if (isset($game['players']) && is_array($game['players'])) {
            $game['players'] = array_map(static function (array $player): array {
                unset($player['join_token']);
                return $player;
            }, $game['players']);
        }

        return $game;
    }

    public function getGlobalStats(): array
    {
        return [
            'factions' => $this->db->query('SELECT * FROM global_faction_stats ORDER BY stance_key ASC')->fetchAll(),
            'cards' => $this->db->query('SELECT * FROM global_card_stats ORDER BY times_seen DESC, card_title ASC')->fetchAll(),
        ];
    }

    private function assertHostToken(array $storedState, ?string $hostToken): void
    {
        $expectedHash = $storedState['__hostTokenHash'] ?? null;

        if (!$expectedHash) {
            throw new RuntimeException('This legacy game does not have host authorization. Create a new lobby to continue safely.');
        }

        if (!$hostToken || !hash_equals($expectedHash, hash('sha256', $hostToken))) {
            throw new RuntimeException('Host authorization failed for this game.');
        }
    }

    private function syncPlayers(int $gameId, array $players): void
    {
        $slots = [];

        foreach ($players as $index => $player) {
            $slot = (int)($player['id'] ?? ($index + 1));
            $slots[] = $slot;
            $stanceKey = $player['stanceKey'] ?? $player['stance_key'] ?? null;

            if (!$stanceKey && isset($player['stanceIndex'])) {
                $stanceKey = ['FL', 'L', 'C', 'R', 'FR'][(int)$player['stanceIndex']] ?? 'C';
            }

            $stmt = $this->db->prepare('
                INSERT INTO game_players (game_id, player_slot, name, stance_key, is_ai, join_token)
                VALUES (:game_id, :player_slot, :name, :stance_key, :is_ai, :join_token)
                ON DUPLICATE KEY UPDATE
                    name = VALUES(name),
                    stance_key = VALUES(stance_key),
                    is_ai = VALUES(is_ai),
                    join_token = COALESCE(join_token, VALUES(join_token))
            ');

            $stmt->execute([
                ':game_id' => $gameId,
                ':player_slot' => $slot,
                ':name' => $player['name'] ?? ('Player ' . $slot),
                ':stance_key' => $stanceKey ?: 'C',
                ':is_ai' => !empty($player['isAI']) ? 1 : 0,
                ':join_token' => $player['joinToken'] ?? bin2hex(random_bytes(16)),
            ]);
        }

        if ($slots) {
            $placeholders = implode(',', array_fill(0, count($slots), '?'));
            $stmt = $this->db->prepare("DELETE FROM game_players WHERE game_id = ? AND player_slot NOT IN ($placeholders)");
            $stmt->execute(array_merge([$gameId], $slots));
        } else {
            $stmt = $this->db->prepare('DELETE FROM game_players WHERE game_id = ?');
            $stmt->execute([$gameId]);
        }
    }

    private function recordCompletedGameDetails(int $gameId, array $state): void
    {
        $playerStmt = $this->db->prepare('SELECT id, player_slot FROM game_players WHERE game_id = :game_id');
        $playerStmt->execute([':game_id' => $gameId]);
        $playerIds = [];
        foreach ($playerStmt->fetchAll() as $player) {
            $playerIds[(int)$player['player_slot']] = (int)$player['id'];
        }

        $records = array_reverse($state['passedCards'] ?? []);
        foreach ($records as $record) {
            $impact = $record['impact'] ?? [];
            $turnStmt = $this->db->prepare('
                INSERT INTO game_turns (
                    game_id, turn_number, player_id, card_title, card_category, result_label,
                    individual_delta, community_delta, scores_json
                ) VALUES (
                    :game_id, :turn_number, :player_id, :card_title, :card_category, :result_label,
                    :individual_delta, :community_delta, :scores_json
                )
            ');
            $ownerSlot = (int)($record['ownerPlayerId'] ?? 0);
            $turnStmt->execute([
                ':game_id' => $gameId,
                ':turn_number' => (int)($record['turn'] ?? 0),
                ':player_id' => $playerIds[$ownerSlot] ?? null,
                ':card_title' => $record['cardTitle'] ?? 'Unknown card',
                ':card_category' => $record['category'] ?? 'Unknown',
                ':result_label' => !empty($record['passed']) ? 'resolved' : 'rejected_or_gridlock',
                ':individual_delta' => (int)($impact['individual'] ?? 0),
                ':community_delta' => (int)($impact['community'] ?? 0),
                ':scores_json' => null,
            ]);

            $turnId = (int)$this->db->lastInsertId();
            foreach (($record['votes'] ?? []) as $vote) {
                $slot = (int)($vote['playerId'] ?? 0);
                if (!$slot || empty($playerIds[$slot])) continue;

                $voteStmt = $this->db->prepare('
                    INSERT INTO game_votes (game_id, turn_id, player_id, choice, is_owner_suggestion)
                    VALUES (:game_id, :turn_id, :player_id, :choice, :is_owner_suggestion)
                ');
                $voteStmt->execute([
                    ':game_id' => $gameId,
                    ':turn_id' => $turnId,
                    ':player_id' => $playerIds[$slot],
                    ':choice' => (string)($vote['choice'] ?? ''),
                    ':is_owner_suggestion' => $slot === $ownerSlot ? 1 : 0,
                ]);
            }

            $cardStmt = $this->db->prepare('
                INSERT INTO global_card_stats (
                    card_title, card_category, times_seen, times_passed, times_rejected,
                    total_individual_delta, total_community_delta
                ) VALUES (
                    :card_title, :card_category, 1, :times_passed, :times_rejected,
                    :individual_delta, :community_delta
                )
                ON DUPLICATE KEY UPDATE
                    times_seen = times_seen + 1,
                    times_passed = times_passed + VALUES(times_passed),
                    times_rejected = times_rejected + VALUES(times_rejected),
                    total_individual_delta = total_individual_delta + VALUES(total_individual_delta),
                    total_community_delta = total_community_delta + VALUES(total_community_delta)
            ');
            $passed = !empty($record['passed']);
            $cardStmt->execute([
                ':card_title' => $record['cardTitle'] ?? 'Unknown card',
                ':card_category' => $record['category'] ?? 'Unknown',
                ':times_passed' => $passed ? 1 : 0,
                ':times_rejected' => $passed ? 0 : 1,
                ':individual_delta' => (int)($impact['individual'] ?? 0),
                ':community_delta' => (int)($impact['community'] ?? 0),
            ]);
        }
    }

    private function incrementFactionStats(string $winningStance, array $finalScores): void
    {
        foreach (['FL', 'L', 'C', 'R', 'FR'] as $stance) {
            $stmt = $this->db->prepare('
                INSERT INTO global_faction_stats (stance_key, games_played, games_won, total_score)
                VALUES (:stance_key, 1, :games_won, :total_score)
                ON DUPLICATE KEY UPDATE
                    games_played = games_played + 1,
                    games_won = games_won + VALUES(games_won),
                    total_score = total_score + VALUES(total_score)
            ');

            $stmt->execute([
                ':stance_key' => $stance,
                ':games_won' => $stance === $winningStance ? 1 : 0,
                ':total_score' => (int)($finalScores[$stance] ?? 0),
            ]);
        }
    }

    private function detectWinningStance(array $state): string
    {
        $scores = $state['teamScores'] ?? [];
        $winner = 'C';
        $bestScore = PHP_INT_MIN;

        foreach (['FL', 'L', 'C', 'R', 'FR'] as $stance) {
            $score = (int)($scores[$stance] ?? 0);
            if ($score > $bestScore) {
                $bestScore = $score;
                $winner = $stance;
            }
        }

        return $winner;
    }

    private function generatePublicCode(): string
    {
        do {
            $code = strtoupper(substr(bin2hex(random_bytes(4)), 0, 8));
            $exists = $this->findByCode($code);
        } while ($exists);

        return $code;
    }
}
