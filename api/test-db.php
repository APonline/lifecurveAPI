<?php

require_once("../config/db.php");

try {

    $stmt = $pdo->query("SELECT NOW() AS server_time");
    $result = $stmt->fetch(PDO::FETCH_ASSOC);

    echo json_encode([
        "success" => true,
        "message" => "DB Connected",
        "time" => $result["server_time"]
    ]);

} catch(Exception $e){

    echo json_encode([
        "success"=>false,
        "error"=>$e->getMessage()
    ]);

}