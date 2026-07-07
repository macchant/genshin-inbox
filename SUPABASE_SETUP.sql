-- ============================================
-- SUPABASE SETUP SCRIPT FOR GINSHIN INBOX
-- ============================================
-- Run this in your Supabase SQL Editor:
-- https://supabase.com/dashboard -> SQL Editor
-- ============================================

-- 1. Create the messages table
CREATE TABLE IF NOT EXISTS messages (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    player_name TEXT NOT NULL,
    uid TEXT NOT NULL,
    message TEXT NOT NULL,
    contact_method TEXT DEFAULT '',
    sender_type TEXT DEFAULT 'web',
    status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'replied', 'resolved')),
    reply TEXT DEFAULT '',
    replied_by TEXT DEFAULT '',
    replied_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2. Create indexes for better performance
CREATE INDEX IF NOT EXISTS idx_messages_uid ON messages(uid);
CREATE INDEX IF NOT EXISTS idx_messages_status ON messages(status);
CREATE INDEX IF NOT EXISTS idx_messages_created_at ON messages(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_sender_type ON messages(sender_type);

-- 3. Disable Row Level Security for simplicity
-- (Since we're using server-side auth with API keys)
ALTER TABLE messages DISABLE ROW LEVEL SECURITY;

-- 4. Enable Row Level Security with proper policies (OPTIONAL - uncomment if needed)
-- ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
--
-- -- Allow anyone to INSERT (submit messages)
-- CREATE POLICY "Allow insert" ON messages
--   FOR INSERT WITH CHECK (true);
--
-- -- Allow anyone to SELECT (view messages by UID)
-- CREATE POLICY "Allow select" ON messages
--   FOR SELECT USING (true);
--
-- -- Only allow UPDATE from service role key (our API)
-- CREATE POLICY "Allow update" ON messages
--   FOR UPDATE USING (auth.role() = 'service_role');

-- 5. Optional: Insert sample data for testing
-- Uncomment below to add test data
/*
INSERT INTO messages (player_name, uid, message, contact_method, status)
VALUES
  ('TestPlayer1', '123456789', 'This is a test message', 'discord#1234', 'pending'),
  ('TestPlayer2', '987654321', 'Another test message', '', 'replied'),
  ('PlayerThree', '555555555', 'I need help with my account', 'email@example.com', 'pending');
*/

-- 6. Verify the table was created
SELECT 'Table created successfully!' as status;
SELECT count(*) as total_messages FROM messages;
