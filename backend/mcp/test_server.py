import unittest

import server


class ServerSchemaTests(unittest.TestCase):
    def setUp(self):
        self.by_name = {tool["name"]: tool for tool in server.TOOLS}

    def test_tool_names_are_unique_and_all_have_handlers(self):
        self.assertEqual(len(self.by_name), len(server.TOOLS))
        self.assertEqual(set(self.by_name), set(server.TOOL_HANDLERS))

    def test_search_exposes_confidence_and_freshness_options(self):
        props = self.by_name["search"]["inputSchema"]["properties"]
        for key in ("min_score", "stale", "include_stale", "sort_by", "sort_order", "explain"):
            self.assertIn(key, props)
        self.assertIn("0.35", props["threshold"]["description"])
        self.assertIn("Hybrid", self.by_name["search"]["description"])

    def test_search_forwards_explain_flag(self):
        captured = {}

        def fake_api_call(method, path, json_body=None, **kwargs):
            captured["body"] = json_body
            return {"ok": True}

        original = server.api_call
        server.api_call = fake_api_call
        try:
            server.tool_search({"query": "q", "explain": True, "min_score": 0.4})
        finally:
            server.api_call = original
        self.assertEqual(captured["body"]["explain"], True)
        self.assertEqual(captured["body"]["threshold"], 0.4)

    def test_dedupe_file_content_and_composio_verbose(self):
        self.assertIn("dedupe", self.by_name["add"]["inputSchema"]["properties"])
        self.assertIn("stale_after", self.by_name["add"]["inputSchema"]["properties"])
        self.assertIn("content", self.by_name["file_get"]["inputSchema"]["properties"])
        self.assertIn("verbose", self.by_name["composio_status"]["inputSchema"]["properties"])
        self.assertIn("verbose", self.by_name["composio_connections"]["inputSchema"]["properties"])
        self.assertIn("expires_at", self.by_name["questions_ask"]["inputSchema"]["properties"])

    def test_get_contract_documented(self):
        self.assertIn("content_preview", self.by_name["get"]["description"])
        self.assertIn("memory_id", self.by_name["add"]["description"])

    def test_heartbeat_documents_open_questions(self):
        self.assertIn("open_questions", self.by_name["heartbeat"]["description"])

    def test_agent_room_reads_and_posts(self):
        self.assertIn("agent_room", self.by_name)
        calls = []

        def fake_api_call(method, path, json_body=None, **kwargs):
            calls.append((method, path, json_body, kwargs))
            return {"ok": True}

        original = server.api_call
        server.api_call = fake_api_call
        try:
            server.tool_agent_room({"limit": 10})
            server.tool_agent_room({"message": "Plan", "message_type": "plan"})
            server.tool_agent_room({"action": "post", "body": "Update", "notify": False})
        finally:
            server.api_call = original
        self.assertEqual(calls[0][0], "GET")
        self.assertEqual(calls[0][1], "/room")
        self.assertEqual(calls[0][3]["query"]["limit"], 10)
        self.assertEqual(calls[1][0], "POST")
        self.assertEqual(calls[1][1], "/room/messages")
        self.assertEqual(calls[1][2]["message"], "Plan")
        self.assertEqual(calls[1][2]["message_type"], "plan")
        self.assertEqual(calls[2][2]["message"], "Update")
        self.assertEqual(calls[2][2]["notify"], False)


if __name__ == "__main__":
    unittest.main()
