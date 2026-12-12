-- Add OpenAI audit labels without modifying or deleting historical records.
BEGIN;
ALTER TABLE public.ai_system_requests DROP CONSTRAINT ai_system_requests_planner_check;
ALTER TABLE public.ai_system_requests ADD CONSTRAINT ai_system_requests_planner_check CHECK (planner IN ('gemini', 'openai', 'rules', 'none'));
ALTER TABLE public.ai_system_requests DROP CONSTRAINT ai_system_requests_synthesis_check;
ALTER TABLE public.ai_system_requests ADD CONSTRAINT ai_system_requests_synthesis_check CHECK (synthesis IN ('gemini', 'openai', 'formatter', 'none'));
COMMIT;
