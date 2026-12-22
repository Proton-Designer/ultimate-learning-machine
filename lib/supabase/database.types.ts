
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "public": {
          Tables: {
            "agent_jobs": {
                  Row: {
                    "attempts": number,"claimed_at": string | null,"claimed_by": string | null,"completed_at": string | null,"consumed_at": string | null,"created_at": string,"dedupe_key": string | null,"error": string | null,"expires_at": string,"id": string,"input": NonNullable<Json>,"input_chars": number,"kind": string,"lease_until": string | null,"result": Json | null,"status": string,"subject_id": string | null,"subject_type": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempts"?: number,"claimed_at"?: string | null,"claimed_by"?: string | null,"completed_at"?: string | null,"consumed_at"?: string | null,"created_at"?: string,"dedupe_key"?: string | null,"error"?: string | null,"expires_at"?: string,"id"?: string,"input": NonNullable<Json>,"input_chars": number,"kind": string,"lease_until"?: string | null,"result"?: Json | null,"status"?: string,"subject_id"?: string | null,"subject_type"?: string | null,"user_id"?: string
                  }
                  Update: {
                    "attempts"?: number,"claimed_at"?: string | null,"claimed_by"?: string | null,"completed_at"?: string | null,"consumed_at"?: string | null,"created_at"?: string,"dedupe_key"?: string | null,"error"?: string | null,"expires_at"?: string,"id"?: string,"input"?: NonNullable<Json>,"input_chars"?: number,"kind"?: string,"lease_until"?: string | null,"result"?: Json | null,"status"?: string,"subject_id"?: string | null,"subject_type"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "agent_jobs_claimed_by_same_user"
      columns: ["user_id","claimed_by"]
isOneToOne: false
      referencedRelation: "mcp_access_tokens"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"ai_feedback_notes": {
                  Row: {
                    "agent_job_id": string | null,"attempt_text": string,"card_id": string | null,"created_at": string,"feedback_text": string,"follow_up_questions": Json | null,"id": string,"kind": string,"lesson_id": string | null,"model": string | null,"provider": string,"seen_at": string | null,"suggested_rating": number | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "agent_job_id"?: string | null,"attempt_text": string,"card_id"?: string | null,"created_at"?: string,"feedback_text": string,"follow_up_questions"?: Json | null,"id"?: string,"kind": string,"lesson_id"?: string | null,"model"?: string | null,"provider"?: string,"seen_at"?: string | null,"suggested_rating"?: number | null,"user_id"?: string
                  }
                  Update: {
                    "agent_job_id"?: string | null,"attempt_text"?: string,"card_id"?: string | null,"created_at"?: string,"feedback_text"?: string,"follow_up_questions"?: Json | null,"id"?: string,"kind"?: string,"lesson_id"?: string | null,"model"?: string | null,"provider"?: string,"seen_at"?: string | null,"suggested_rating"?: number | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "ai_feedback_notes_card_same_user"
      columns: ["user_id","card_id"]
isOneToOne: false
      referencedRelation: "cards"
      referencedColumns: ["user_id","id"]
    },{
      foreignKeyName: "ai_feedback_notes_job_same_user"
      columns: ["user_id","agent_job_id"]
isOneToOne: false
      referencedRelation: "agent_jobs"
      referencedColumns: ["user_id","id"]
    },{
      foreignKeyName: "ai_feedback_notes_lesson_same_user"
      columns: ["user_id","lesson_id"]
isOneToOne: false
      referencedRelation: "lessons"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"ai_usage_log": {
                  Row: {
                    "cached_input_tokens": number,"completion_tokens": number,"cost_usd": number,"created_at": string,"feature": string,"id": number,"input_tokens": number,"key_source": string,"model": string,"prompt_hash": string,"provider": string,"reasoning_tokens": number,"retry_count": number,"succeeded": boolean,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "cached_input_tokens"?: number,"completion_tokens"?: number,"cost_usd"?: number,"created_at"?: string,"feature": string,"id"?: never,"input_tokens"?: number,"key_source": string,"model": string,"prompt_hash": string,"provider"?: string,"reasoning_tokens"?: number,"retry_count"?: number,"succeeded": boolean,"user_id": string
                  }
                  Update: {
                    "cached_input_tokens"?: number,"completion_tokens"?: number,"cost_usd"?: number,"created_at"?: string,"feature"?: string,"id"?: never,"input_tokens"?: number,"key_source"?: string,"model"?: string,"prompt_hash"?: string,"provider"?: string,"reasoning_tokens"?: number,"retry_count"?: number,"succeeded"?: boolean,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"book_ready_notification_log": {
                  Row: {
                    "book_id": string,"created_at": string,"id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "book_id": string,"created_at"?: string,"id"?: string,"user_id"?: string
                  }
                  Update: {
                    "book_id"?: string,"created_at"?: string,"id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "book_ready_notification_log_book_same_user"
      columns: ["user_id","book_id"]
isOneToOne: false
      referencedRelation: "books"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"book_sections": {
                  Row: {
                    "book_id": string,"created_at": string,"id": string,"level": number,"page_end": number | null,"page_start": number | null,"sort_order": number,"summarized_at": string | null,"summarized_by": Database["public"]['Enums']["extracted_by"] | null,"summary": string | null,"summary_model": string | null,"summary_source_chunk_ids": (string)[] | null,"title": string | null,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "book_id": string,"created_at"?: string,"id"?: string,"level"?: number,"page_end"?: number | null,"page_start"?: number | null,"sort_order"?: number,"summarized_at"?: string | null,"summarized_by"?: Database["public"]['Enums']["extracted_by"] | null,"summary"?: string | null,"summary_model"?: string | null,"summary_source_chunk_ids"?: (string)[] | null,"title"?: string | null,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "book_id"?: string,"created_at"?: string,"id"?: string,"level"?: number,"page_end"?: number | null,"page_start"?: number | null,"sort_order"?: number,"summarized_at"?: string | null,"summarized_by"?: Database["public"]['Enums']["extracted_by"] | null,"summary"?: string | null,"summary_model"?: string | null,"summary_source_chunk_ids"?: (string)[] | null,"title"?: string | null,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "book_sections_book_id_fkey"
      columns: ["user_id","book_id"]
isOneToOne: false
      referencedRelation: "books"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"study_groups": {
                  Row: {
                    "id": string,"owner_id": string,"name": string,"code": string,"made_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "id"?: string,"owner_id": string,"name": string,"code": string,"made_at"?: string
                  }
                  Update: {
                    "id"?: string,"owner_id"?: string,"name"?: string,"code"?: string,"made_at"?: string
                  }
                  Relationships: []
                },"group_members": {
                  Row: {
                    "group_id": string,"user_id": string,"shown_name": string,"show_points": boolean,"points": number | null,"points_week": number | null,"joined_at": string,"points_month": number | null,"show_reading": boolean,"reading_title": string | null,"reading_pct": number | null,"words_today": number | null,"activity_updated_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "group_id": string,"user_id": string,"shown_name": string,"show_points"?: boolean,"points"?: number | null,"points_week"?: number | null,"joined_at"?: string,"points_month"?: number | null,"show_reading"?: boolean,"reading_title"?: string | null,"reading_pct"?: number | null,"words_today"?: number | null,"activity_updated_at"?: string | null
                  }
                  Update: {
                    "group_id"?: string,"user_id"?: string,"shown_name"?: string,"show_points"?: boolean,"points"?: number | null,"points_week"?: number | null,"joined_at"?: string,"points_month"?: number | null,"show_reading"?: boolean,"reading_title"?: string | null,"reading_pct"?: number | null,"words_today"?: number | null,"activity_updated_at"?: string | null
                  }
                  Relationships: [{
      foreignKeyName: "group_members_group_fkey"
      columns: ["group_id"]
isOneToOne: false
      referencedRelation: "study_groups"
      referencedColumns: ["id"]
    }]
                },"group_books": {
                  Row: {
                    "group_id": string,"user_id": string,"book_id": string,"title": string,"ideas": Json,"shared_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "group_id": string,"user_id": string,"book_id": string,"title": string,"ideas": Json,"shared_at"?: string
                  }
                  Update: {
                    "group_id"?: string,"user_id"?: string,"book_id"?: string,"title"?: string,"ideas"?: Json,"shared_at"?: string
                  }
                  Relationships: [{
      foreignKeyName: "group_books_member_fkey"
      columns: ["group_id","user_id"]
isOneToOne: false
      referencedRelation: "group_members"
      referencedColumns: ["group_id","user_id"]
    }]
                },"book_rankings": {
                  Row: {
                    "book_id": string,"claim": string | null,"claimed_at": string | null,"ideas": number,"lowered": number,"ranked_at": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "book_id": string,"claim"?: string | null,"claimed_at"?: string | null,"ideas"?: number,"lowered"?: number,"ranked_at"?: string | null,"user_id": string
                  }
                  Update: {
                    "book_id"?: string,"claim"?: string | null,"claimed_at"?: string | null,"ideas"?: number,"lowered"?: number,"ranked_at"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "book_rankings_book_fkey"
      columns: ["user_id","book_id"]
isOneToOne: false
      referencedRelation: "books"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"book_goals": {
                  Row: {
                    "book_id": string,"goal": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "book_id": string,"goal": string,"user_id": string
                  }
                  Update: {
                    "book_id"?: string,"goal"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "book_goals_book_fkey"
      columns: ["user_id","book_id"]
isOneToOne: true
      referencedRelation: "books"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"book_notes": {
                  Row: {
                    "body": string,"book_id": string,"user_id": string,"waiting": string
                  }
                  ComputedFields: never
                  Insert: {
                    "body": string,"book_id": string,"user_id": string,"waiting"?: string
                  }
                  Update: {
                    "body"?: string,"book_id"?: string,"user_id"?: string,"waiting"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "book_notes_book_fkey"
      columns: ["user_id","book_id"]
isOneToOne: true
      referencedRelation: "books"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"book_recall_ideas": {
                  Row: {
                    "lesson_id": string,"mark": string | null,"recall_id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "lesson_id": string,"mark"?: string | null,"recall_id": string,"user_id": string
                  }
                  Update: {
                    "lesson_id"?: string,"mark"?: string | null,"recall_id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "book_recall_ideas_lesson_fkey"
      columns: ["user_id","lesson_id"]
isOneToOne: false
      referencedRelation: "lessons"
      referencedColumns: ["user_id","id"]
    },{
      foreignKeyName: "book_recall_ideas_recall_fkey"
      columns: ["user_id","recall_id"]
isOneToOne: false
      referencedRelation: "book_recalls"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"book_recalls": {
                  Row: {
                    "book_id": string,"id": string,"made_at": string,"user_id": string,"written": string
                  }
                  ComputedFields: never
                  Insert: {
                    "book_id": string,"id": string,"made_at"?: string,"user_id": string,"written": string
                  }
                  Update: {
                    "book_id"?: string,"id"?: string,"made_at"?: string,"user_id"?: string,"written"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "book_recalls_book_fkey"
      columns: ["user_id","book_id"]
isOneToOne: false
      referencedRelation: "books"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"book_test_questions": {
                  Row: {
                    "answered_at": string | null,"card_id": string,"lesson_id": string,"position": number,"rating": number | null,"test_id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "answered_at"?: string | null,"card_id": string,"lesson_id": string,"position": number,"rating"?: number | null,"test_id": string,"user_id": string
                  }
                  Update: {
                    "answered_at"?: string | null,"card_id"?: string,"lesson_id"?: string,"position"?: number,"rating"?: number | null,"test_id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "book_test_questions_card_fkey"
      columns: ["user_id","card_id"]
isOneToOne: false
      referencedRelation: "cards"
      referencedColumns: ["user_id","id"]
    },{
      foreignKeyName: "book_test_questions_lesson_fkey"
      columns: ["user_id","lesson_id"]
isOneToOne: false
      referencedRelation: "lessons"
      referencedColumns: ["user_id","id"]
    },{
      foreignKeyName: "book_test_questions_test_fkey"
      columns: ["user_id","test_id"]
isOneToOne: false
      referencedRelation: "book_tests"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"book_tests": {
                  Row: {
                    "book_id": string,"finished_at": string | null,"id": string,"passed": boolean | null,"started_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "book_id": string,"finished_at"?: string | null,"id"?: string,"passed"?: boolean | null,"started_at"?: string,"user_id": string
                  }
                  Update: {
                    "book_id"?: string,"finished_at"?: string | null,"id"?: string,"passed"?: boolean | null,"started_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "book_tests_book_fkey"
      columns: ["user_id","book_id"]
isOneToOne: false
      referencedRelation: "books"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"books": {
                  Row: {
                    "author": string | null,"cover_hue": number | null,"created_at": string,"deck_completed_at": string | null,"deleted_at": string | null,"error_message": string | null,"file_path": string | null,"file_size_bytes": number | null,"id": string,"ingestion_mode": string,"lesson_count": number,"milestone_80_at": string | null,"page_count": number | null,"progress_pct": number,"reader_doc_version": number | null,"reader_error": string | null,"reader_source": string | null,"reader_source_url": string | null,"reader_status": string,"reader_word_count": number | null,"ready_at": string | null,"stage": Database["public"]['Enums']["ingest_stage"],"status": Database["public"]['Enums']["book_status"],"title": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author"?: string | null,"cover_hue"?: number | null,"created_at"?: string,"deck_completed_at"?: string | null,"deleted_at"?: string | null,"error_message"?: string | null,"file_path"?: string | null,"file_size_bytes"?: number | null,"id"?: string,"ingestion_mode"?: string,"lesson_count"?: number,"milestone_80_at"?: string | null,"page_count"?: number | null,"progress_pct"?: number,"reader_doc_version"?: number | null,"reader_error"?: string | null,"reader_source"?: string | null,"reader_source_url"?: string | null,"reader_status"?: string,"reader_word_count"?: number | null,"ready_at"?: string | null,"stage"?: Database["public"]['Enums']["ingest_stage"],"status"?: Database["public"]['Enums']["book_status"],"title": string,"user_id": string
                  }
                  Update: {
                    "author"?: string | null,"cover_hue"?: number | null,"created_at"?: string,"deck_completed_at"?: string | null,"deleted_at"?: string | null,"error_message"?: string | null,"file_path"?: string | null,"file_size_bytes"?: number | null,"id"?: string,"ingestion_mode"?: string,"lesson_count"?: number,"milestone_80_at"?: string | null,"page_count"?: number | null,"progress_pct"?: number,"reader_doc_version"?: number | null,"reader_error"?: string | null,"reader_source"?: string | null,"reader_source_url"?: string | null,"reader_status"?: string,"reader_word_count"?: number | null,"ready_at"?: string | null,"stage"?: Database["public"]['Enums']["ingest_stage"],"status"?: Database["public"]['Enums']["book_status"],"title"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"card_states": {
                  Row: {
                    "book_id": string,"card_id": string,"difficulty": number | null,"due_at": string | null,"id": string,"lapses": number,"last_rating": number | null,"last_review_at": string | null,"learning_steps": number,"reps": number,"stability": number | null,"state": Database["public"]['Enums']["fsrs_state"],"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "book_id": string,"card_id": string,"difficulty"?: number | null,"due_at"?: string | null,"id"?: string,"lapses"?: number,"last_rating"?: number | null,"last_review_at"?: string | null,"learning_steps"?: number,"reps"?: number,"stability"?: number | null,"state"?: Database["public"]['Enums']["fsrs_state"],"user_id": string
                  }
                  Update: {
                    "book_id"?: string,"card_id"?: string,"difficulty"?: number | null,"due_at"?: string | null,"id"?: string,"lapses"?: number,"last_rating"?: number | null,"last_review_at"?: string | null,"learning_steps"?: number,"reps"?: number,"stability"?: number | null,"state"?: Database["public"]['Enums']["fsrs_state"],"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "card_states_book_id_fkey"
      columns: ["user_id","book_id"]
isOneToOne: false
      referencedRelation: "books"
      referencedColumns: ["user_id","id"]
    },{
      foreignKeyName: "card_states_card_id_fkey"
      columns: ["user_id","card_id"]
isOneToOne: false
      referencedRelation: "cards"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"cards": {
                  Row: {
                    "answer": string,"book_id": string,"id": string,"lesson_id": string,"prompt": string,"prompt_type": Database["public"]['Enums']["prompt_type"],"sort_order": number,"suspended_at": string | null,"suspended_reason": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "answer": string,"book_id": string,"id"?: string,"lesson_id": string,"prompt": string,"prompt_type": Database["public"]['Enums']["prompt_type"],"sort_order"?: number,"suspended_at"?: string | null,"suspended_reason"?: string | null,"user_id": string
                  }
                  Update: {
                    "answer"?: string,"book_id"?: string,"id"?: string,"lesson_id"?: string,"prompt"?: string,"prompt_type"?: Database["public"]['Enums']["prompt_type"],"sort_order"?: number,"suspended_at"?: string | null,"suspended_reason"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "cards_book_id_fkey"
      columns: ["user_id","book_id"]
isOneToOne: false
      referencedRelation: "books"
      referencedColumns: ["user_id","id"]
    },{
      foreignKeyName: "cards_lesson_id_fkey"
      columns: ["user_id","lesson_id"]
isOneToOne: false
      referencedRelation: "lessons"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"due_card_notification_log": {
                  Row: {
                    "created_at": string,"id": string,"sent_date": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"sent_date": string,"user_id"?: string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"sent_date"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"fsrs_user_parameters": {
                  Row: {
                    "created_at": string,"loss": number | null,"review_count_at_train": number,"trained_at": string,"updated_at": string,"user_id": string,"weights": (number)[]
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"loss"?: number | null,"review_count_at_train": number,"trained_at": string,"updated_at"?: string,"user_id": string,"weights": (number)[]
                  }
                  Update: {
                    "created_at"?: string,"loss"?: number | null,"review_count_at_train"?: number,"trained_at"?: string,"updated_at"?: string,"user_id"?: string,"weights"?: (number)[]
                  }
                  Relationships: [
                    
                  ]
                },"feature_opens": {
                  Row: {
                    "day": string,"feature": string,"opens": number,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "day": string,"feature": string,"opens"?: number,"user_id": string
                  }
                  Update: {
                    "day"?: string,"feature"?: string,"opens"?: number,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"feed_seen": {
                  Row: {
                    "lesson_id": string,"seen_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "lesson_id": string,"seen_at"?: string,"user_id": string
                  }
                  Update: {
                    "lesson_id"?: string,"seen_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "feed_seen_lesson_fkey"
      columns: ["user_id","lesson_id"]
isOneToOne: false
      referencedRelation: "lessons"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"ingestion_driver_heartbeats": {
                  Row: {
                    "id": number,"last_kicked_at": string | null,"last_polled_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "id": number,"last_kicked_at"?: string | null,"last_polled_at": string
                  }
                  Update: {
                    "id"?: number,"last_kicked_at"?: string | null,"last_polled_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"ingestion_job_stage_attempts": {
                  Row: {
                    "attempt": number,"chunk_index": number | null,"created_at": string,"error": string | null,"finished_at": string | null,"id": string,"job_id": string,"stage": Database["public"]['Enums']["ingest_stage"],"started_at": string,"succeeded": boolean | null,"tokens_in": number | null,"tokens_out": number | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempt"?: number,"chunk_index"?: number | null,"created_at"?: string,"error"?: string | null,"finished_at"?: string | null,"id"?: string,"job_id": string,"stage": Database["public"]['Enums']["ingest_stage"],"started_at"?: string,"succeeded"?: boolean | null,"tokens_in"?: number | null,"tokens_out"?: number | null,"user_id": string
                  }
                  Update: {
                    "attempt"?: number,"chunk_index"?: number | null,"created_at"?: string,"error"?: string | null,"finished_at"?: string | null,"id"?: string,"job_id"?: string,"stage"?: Database["public"]['Enums']["ingest_stage"],"started_at"?: string,"succeeded"?: boolean | null,"tokens_in"?: number | null,"tokens_out"?: number | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "ingestion_job_stage_attempts_job_id_fkey"
      columns: ["user_id","job_id"]
isOneToOne: false
      referencedRelation: "ingestion_jobs"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"ingestion_jobs": {
                  Row: {
                    "book_id": string,"consecutive_skipped_positions": number,"created_at": string,"cursor_attempt": number,"cursor_chunk_index": number | null,"id": string,"last_error": string | null,"leased_until": string | null,"max_attempts": number,"reingest": boolean,"skipped_positions": number,"stage": Database["public"]['Enums']["ingest_stage"],"updated_at": string,"user_id": string,"waiting_on_agent_since": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "book_id": string,"consecutive_skipped_positions"?: number,"created_at"?: string,"cursor_attempt"?: number,"cursor_chunk_index"?: number | null,"id"?: string,"last_error"?: string | null,"leased_until"?: string | null,"max_attempts"?: number,"reingest"?: boolean,"skipped_positions"?: number,"stage"?: Database["public"]['Enums']["ingest_stage"],"updated_at"?: string,"user_id": string,"waiting_on_agent_since"?: string | null
                  }
                  Update: {
                    "book_id"?: string,"consecutive_skipped_positions"?: number,"created_at"?: string,"cursor_attempt"?: number,"cursor_chunk_index"?: number | null,"id"?: string,"last_error"?: string | null,"leased_until"?: string | null,"max_attempts"?: number,"reingest"?: boolean,"skipped_positions"?: number,"stage"?: Database["public"]['Enums']["ingest_stage"],"updated_at"?: string,"user_id"?: string,"waiting_on_agent_since"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "ingestion_jobs_book_id_fkey"
      columns: ["user_id","book_id"]
isOneToOne: false
      referencedRelation: "books"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"lesson_examples": {
                  Row: {
                    "example": string,"lesson_id": string,"made_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "example": string,"lesson_id": string,"made_at"?: string,"user_id": string
                  }
                  Update: {
                    "example"?: string,"lesson_id"?: string,"made_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "lesson_examples_lesson_fkey"
      columns: ["user_id","lesson_id"]
isOneToOne: false
      referencedRelation: "lessons"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"lesson_importance": {
                  Row: {
                    "book_id": string,"lesson_id": string,"reason": string,"tier": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "book_id": string,"lesson_id": string,"reason": string,"tier": string,"user_id": string
                  }
                  Update: {
                    "book_id"?: string,"lesson_id"?: string,"reason"?: string,"tier"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "lesson_importance_lesson_fkey"
      columns: ["user_id","lesson_id"]
isOneToOne: false
      referencedRelation: "lessons"
      referencedColumns: ["user_id","id"]
    },                    {
      foreignKeyName: "lesson_importance_ranking_fkey"
      columns: ["user_id","book_id"]
isOneToOne: false
      referencedRelation: "book_rankings"
      referencedColumns: ["user_id","book_id"]
    }
                  ]
                },"book_prerequisites": {
 Row: { "book_id": string,"claim": string | null,"claimed_at": string | null,"dropped": number,"found_at": string | null,"lesson_ids": string[],"user_id": string }
 ComputedFields: never
 Insert: { "book_id": string,"claim"?: string | null,"claimed_at"?: string | null,"dropped"?: number,"found_at"?: string | null,"lesson_ids"?: string[],"user_id": string }
 Update: { "book_id"?: string,"claim"?: string | null,"claimed_at"?: string | null,"dropped"?: number,"found_at"?: string | null,"lesson_ids"?: string[],"user_id"?: string }
 Relationships: [ { foreignKeyName: "book_prerequisites_book_fkey"; columns: ["user_id","book_id"]; isOneToOne: false; referencedRelation: "books"; referencedColumns: ["user_id","id"] } ]
 },"comparison_reasons": {
 Row: { "anchor_id": string,"lesson_id": string,"reason": string,"user_id": string }
 ComputedFields: never
 Insert: { "anchor_id": string,"lesson_id": string,"reason": string,"user_id": string }
 Update: { "anchor_id"?: string,"lesson_id"?: string,"reason"?: string,"user_id"?: string }
 Relationships: [ { foreignKeyName: "comparison_reasons_head_fkey"; columns: ["user_id","anchor_id"]; isOneToOne: false; referencedRelation: "concept_comparisons"; referencedColumns: ["user_id","anchor_id"] }, { foreignKeyName: "comparison_reasons_lesson_fkey"; columns: ["user_id","lesson_id"]; isOneToOne: false; referencedRelation: "lessons"; referencedColumns: ["user_id","id"] } ]
 },"pair_comparisons": {
 Row: { "compared_at": string,"lesson_a": string,"lesson_b": string,"print_a": string,"print_b": string,"reason_a": string,"reason_b": string,"user_id": string,"verdict": string }
 ComputedFields: never
 Insert: { "compared_at"?: string,"lesson_a": string,"lesson_b": string,"print_a": string,"print_b": string,"reason_a": string,"reason_b": string,"user_id": string,"verdict": string }
 Update: { "compared_at"?: string,"lesson_a"?: string,"lesson_b"?: string,"print_a"?: string,"print_b"?: string,"reason_a"?: string,"reason_b"?: string,"user_id"?: string,"verdict"?: string }
 Relationships: [ { foreignKeyName: "pair_comparisons_lesson_a_fkey"; columns: ["user_id","lesson_a"]; isOneToOne: false; referencedRelation: "lessons"; referencedColumns: ["user_id","id"] }, { foreignKeyName: "pair_comparisons_lesson_b_fkey"; columns: ["user_id","lesson_b"]; isOneToOne: false; referencedRelation: "lessons"; referencedColumns: ["user_id","id"] } ]
 },"pair_searches": {
 Row: { "claim": string | null,"claimed_at": string | null,"user_id": string }
 ComputedFields: never
 Insert: { "claim"?: string | null,"claimed_at"?: string | null,"user_id": string }
 Update: { "claim"?: string | null,"claimed_at"?: string | null,"user_id"?: string }
 Relationships: []
 },"concept_comparisons": {
 Row: { "anchor_id": string,"claim": string | null,"claimed_at": string | null,"compared_at": string | null,"lesson_count": number | null,"stance": string | null,"user_id": string }
 ComputedFields: never
 Insert: { "anchor_id": string,"claim"?: string | null,"claimed_at"?: string | null,"compared_at"?: string | null,"lesson_count"?: number | null,"stance"?: string | null,"user_id": string }
 Update: { "anchor_id"?: string,"claim"?: string | null,"claimed_at"?: string | null,"compared_at"?: string | null,"lesson_count"?: number | null,"stance"?: string | null,"user_id"?: string }
 Relationships: [ { foreignKeyName: "concept_comparisons_anchor_fkey"; columns: ["user_id","anchor_id"]; isOneToOne: false; referencedRelation: "lessons"; referencedColumns: ["user_id","id"] } ]
 },"lesson_prerequisites": {
 Row: { "book_id": string,"lesson_id": string,"needs_id": string,"user_id": string }
 ComputedFields: never
 Insert: { "book_id": string,"lesson_id": string,"needs_id": string,"user_id": string }
 Update: { "book_id"?: string,"lesson_id"?: string,"needs_id"?: string,"user_id"?: string }
 Relationships: [ { foreignKeyName: "lesson_prerequisites_head_fkey"; columns: ["user_id","book_id"]; isOneToOne: false; referencedRelation: "book_prerequisites"; referencedColumns: ["user_id","book_id"] }, { foreignKeyName: "lesson_prerequisites_lesson_fkey"; columns: ["user_id","lesson_id"]; isOneToOne: false; referencedRelation: "lessons"; referencedColumns: ["user_id","id"] }, { foreignKeyName: "lesson_prerequisites_needs_fkey"; columns: ["user_id","needs_id"]; isOneToOne: false; referencedRelation: "lessons"; referencedColumns: ["user_id","id"] } ]
 },"lesson_promotions": {
                  Row: {
                    "accepted_text": string,"cadence": string | null,"created_at": string,"cue": string | null,"id": string,"lesson_id": string,"retired_at": string | null,"started_at": string,"user_id": string,"verdict_due_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "accepted_text": string,"cadence"?: string | null,"created_at"?: string,"cue"?: string | null,"id"?: string,"lesson_id": string,"retired_at"?: string | null,"started_at"?: string,"user_id": string,"verdict_due_at"?: string
                  }
                  Update: {
                    "accepted_text"?: string,"cadence"?: string | null,"created_at"?: string,"cue"?: string | null,"id"?: string,"lesson_id"?: string,"retired_at"?: string | null,"started_at"?: string,"user_id"?: string,"verdict_due_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "lesson_promotions_user_id_lesson_id_fkey"
      columns: ["user_id","lesson_id"]
isOneToOne: false
      referencedRelation: "lessons"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"concept_matches": {
                  Row: {
                    "decided_at": string,"decided_by": string,"lesson_a": string,"lesson_b": string,"model": string | null,"same": boolean,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "decided_at"?: string,"decided_by": string,"lesson_a": string,"lesson_b": string,"model"?: string | null,"same": boolean,"user_id": string
                  }
                  Update: {
                    "decided_at"?: string,"decided_by"?: string,"lesson_a"?: string,"lesson_b"?: string,"model"?: string | null,"same"?: boolean,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "concept_matches_lesson_a_fkey"
      columns: ["user_id","lesson_a"]
isOneToOne: false
      referencedRelation: "lessons"
      referencedColumns: ["user_id","id"]
    },{
      foreignKeyName: "concept_matches_lesson_b_fkey"
      columns: ["user_id","lesson_b"]
isOneToOne: false
      referencedRelation: "lessons"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"lesson_verdicts": {
                  Row: {
                    "id": string,"promotion_id": string,"reason": string | null,"user_id": string,"verdict": Database["public"]['Enums']["lesson_verdict"],"verdict_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "id"?: string,"promotion_id": string,"reason"?: string | null,"user_id": string,"verdict": Database["public"]['Enums']["lesson_verdict"],"verdict_at"?: string
                  }
                  Update: {
                    "id"?: string,"promotion_id"?: string,"reason"?: string | null,"user_id"?: string,"verdict"?: Database["public"]['Enums']["lesson_verdict"],"verdict_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "lesson_verdicts_user_id_promotion_id_fkey"
      columns: ["user_id","promotion_id"]
isOneToOne: false
      referencedRelation: "lesson_promotions"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"podcast_episodes": {
                  Row: {
                    "lesson_id": string,"lesson_ids": string[],"made_at": string,"script": string,"title": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "lesson_id": string,"lesson_ids": string[],"made_at"?: string,"script": string,"title": string,"user_id": string
                  }
                  Update: {
                    "lesson_id"?: string,"lesson_ids"?: string[],"made_at"?: string,"script"?: string,"title"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "podcast_episodes_lesson_fkey"
      columns: ["user_id","lesson_id"]
isOneToOne: false
      referencedRelation: "lessons"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"lesson_angles": {
                  Row: {
                    "content": Json,"kind": string,"lesson_id": string,"made_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "content": Json,"kind": string,"lesson_id": string,"made_at"?: string,"user_id": string
                  }
                  Update: {
                    "content"?: Json,"kind"?: string,"lesson_id"?: string,"made_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "lesson_angles_lesson_fkey"
      columns: ["user_id","lesson_id"]
isOneToOne: false
      referencedRelation: "lessons"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"lesson_stories": {
                  Row: {
                    "lesson_id": string,"made_at": string,"story": string,"title": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "lesson_id": string,"made_at"?: string,"story": string,"title": string,"user_id": string
                  }
                  Update: {
                    "lesson_id"?: string,"made_at"?: string,"story"?: string,"title"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "lesson_stories_lesson_fkey"
      columns: ["user_id","lesson_id"]
isOneToOne: false
      referencedRelation: "lessons"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"palace_spots": {
                  Row: {
                    "detail": string,"id": string,"image": string,"image_by": string | null,"item": string,"lesson_id": string | null,"palace_id": string,"place_id": string | null,"route_id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "detail"?: string,"id"?: string,"image"?: string,"image_by"?: string | null,"item": string,"lesson_id"?: string | null,"palace_id": string,"place_id"?: string | null,"route_id": string,"user_id": string
                  }
                  Update: {
                    "detail"?: string,"id"?: string,"image"?: string,"image_by"?: string | null,"item"?: string,"lesson_id"?: string | null,"palace_id"?: string,"place_id"?: string | null,"route_id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "palace_spots_palace_fkey"
      columns: ["user_id","palace_id","route_id"]
isOneToOne: false
      referencedRelation: "palaces"
      referencedColumns: ["user_id","id","route_id"]
    },{
      foreignKeyName: "palace_spots_place_fkey"
      columns: ["user_id","route_id","place_id"]
isOneToOne: false
      referencedRelation: "route_places"
      referencedColumns: ["user_id","route_id","id"]
    },{
      foreignKeyName: "palace_spots_lesson_fkey"
      columns: ["user_id","lesson_id"]
isOneToOne: false
      referencedRelation: "lessons"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"palace_walks": {
                  Row: {
                    "direction": string,"id": string,"missed": string[],"mode": string,"palace_id": string,"recalled": number | null,"total": number,"user_id": string,"walked_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "direction"?: string,"id"?: string,"missed"?: string[],"mode": string,"palace_id": string,"recalled"?: number | null,"total": number,"user_id": string,"walked_at"?: string
                  }
                  Update: {
                    "direction"?: string,"id"?: string,"missed"?: string[],"mode"?: string,"palace_id"?: string,"recalled"?: number | null,"total"?: number,"user_id"?: string,"walked_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "palace_walks_palace_fkey"
      columns: ["user_id","palace_id"]
isOneToOne: false
      referencedRelation: "palaces"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"palaces": {
                  Row: {
                    "book_id": string | null,"created_at": string,"due_at": string | null,"id": string,"keep": boolean,"ladder_step": number,"last_walk_at": string | null,"route_id": string,"source": string,"title": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "book_id"?: string | null,"created_at"?: string,"due_at"?: string | null,"id"?: string,"keep"?: boolean,"ladder_step"?: number,"last_walk_at"?: string | null,"route_id": string,"source": string,"title": string,"user_id": string
                  }
                  Update: {
                    "book_id"?: string | null,"created_at"?: string,"due_at"?: string | null,"id"?: string,"keep"?: boolean,"ladder_step"?: number,"last_walk_at"?: string | null,"route_id"?: string,"source"?: string,"title"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "palaces_route_fkey"
      columns: ["user_id","route_id"]
isOneToOne: false
      referencedRelation: "routes"
      referencedColumns: ["user_id","id"]
    },{
      foreignKeyName: "palaces_book_fkey"
      columns: ["user_id","book_id"]
isOneToOne: false
      referencedRelation: "books"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"route_places": {
                  Row: {
                    "id": string,"name": string,"note": string,"position": number,"route_id": string,"user_id": string,"at_ms": number | null,"still_path": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "id"?: string,"name": string,"note"?: string,"position": number,"route_id": string,"user_id": string,"at_ms"?: number | null,"still_path"?: string | null
                  }
                  Update: {
                    "id"?: string,"name"?: string,"note"?: string,"position"?: number,"route_id"?: string,"user_id"?: string,"at_ms"?: number | null,"still_path"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "route_places_route_fkey"
      columns: ["user_id","route_id"]
isOneToOne: false
      referencedRelation: "routes"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"routes": {
                  Row: {
                    "created_at": string,"id": string,"kind": string,"learned_at": string | null,"name": string,"scene_version": number | null,"user_id": string,"video_path": string | null,"video_type": string | null,"video_ms": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"kind"?: string,"learned_at"?: string | null,"name": string,"scene_version"?: number | null,"user_id": string,"video_path"?: string | null,"video_type"?: string | null,"video_ms"?: number | null
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"kind"?: string,"learned_at"?: string | null,"name"?: string,"scene_version"?: number | null,"user_id"?: string,"video_path"?: string | null,"video_type"?: string | null,"video_ms"?: number | null
                  }
                  Relationships: [
                    
                  ]
                },"lessons": {
                  Row: {
                    "action_template": string | null,"ai_example": string | null,"book_id": string,"core_claim": string | null,"created_at": string,"embedding": string | null,"embedding_model": string | null,"evidence_strength": Database["public"]['Enums']["evidence_strength"] | null,"extracted_by": Database["public"]['Enums']["extracted_by"] | null,"hidden_at": string | null,"id": string,"mechanism": string | null,"page_ref": number | null,"provenance_quote": string,"rank": number | null,"relevance_floor": Database["public"]['Enums']["relevance_floor_status"],"section_id": string | null,"source_chunk_id": string | null,"status": Database["public"]['Enums']["lesson_status"],"title": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "action_template"?: string | null,"ai_example"?: string | null,"book_id": string,"core_claim"?: string | null,"created_at"?: string,"embedding"?: string | null,"embedding_model"?: string | null,"evidence_strength"?: Database["public"]['Enums']["evidence_strength"] | null,"extracted_by"?: Database["public"]['Enums']["extracted_by"] | null,"hidden_at"?: string | null,"id"?: string,"mechanism"?: string | null,"page_ref"?: number | null,"provenance_quote": string,"rank"?: number | null,"relevance_floor"?: Database["public"]['Enums']["relevance_floor_status"],"section_id"?: string | null,"source_chunk_id"?: string | null,"status"?: Database["public"]['Enums']["lesson_status"],"title": string,"user_id": string
                  }
                  Update: {
                    "action_template"?: string | null,"ai_example"?: string | null,"book_id"?: string,"core_claim"?: string | null,"created_at"?: string,"embedding"?: string | null,"embedding_model"?: string | null,"evidence_strength"?: Database["public"]['Enums']["evidence_strength"] | null,"extracted_by"?: Database["public"]['Enums']["extracted_by"] | null,"hidden_at"?: string | null,"id"?: string,"mechanism"?: string | null,"page_ref"?: number | null,"provenance_quote"?: string,"rank"?: number | null,"relevance_floor"?: Database["public"]['Enums']["relevance_floor_status"],"section_id"?: string | null,"source_chunk_id"?: string | null,"status"?: Database["public"]['Enums']["lesson_status"],"title"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "lessons_book_id_fkey"
      columns: ["user_id","book_id"]
isOneToOne: false
      referencedRelation: "books"
      referencedColumns: ["user_id","id"]
    },{
      foreignKeyName: "lessons_section_id_fkey"
      columns: ["user_id","section_id"]
isOneToOne: false
      referencedRelation: "book_sections"
      referencedColumns: ["user_id","id"]
    },{
      foreignKeyName: "lessons_source_chunk_id_fkey"
      columns: ["user_id","source_chunk_id"]
isOneToOne: false
      referencedRelation: "source_chunks"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"mcp_access_tokens": {
                  Row: {
                    "client_kind": string,"created_at": string,"expires_at": string | null,"id": string,"label": string | null,"last_used_at": string | null,"revoked_at": string | null,"scopes": (string)[],"token_hash": string,"token_last4": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_kind"?: string,"created_at"?: string,"expires_at"?: string | null,"id"?: string,"label"?: string | null,"last_used_at"?: string | null,"revoked_at"?: string | null,"scopes": (string)[],"token_hash": string,"token_last4": string,"user_id": string
                  }
                  Update: {
                    "client_kind"?: string,"created_at"?: string,"expires_at"?: string | null,"id"?: string,"label"?: string | null,"last_used_at"?: string | null,"revoked_at"?: string | null,"scopes"?: (string)[],"token_hash"?: string,"token_last4"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"mcp_audit_log": {
                  Row: {
                    "args": NonNullable<Json>,"created_at": string,"id": number,"operation": string,"outcome": string,"result_summary": string | null,"token_id": string | null,"tool_name": string,"transport": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "args": NonNullable<Json>,"created_at"?: string,"id"?: never,"operation": string,"outcome": string,"result_summary"?: string | null,"token_id"?: string | null,"tool_name": string,"transport"?: string,"user_id": string
                  }
                  Update: {
                    "args"?: NonNullable<Json>,"created_at"?: string,"id"?: never,"operation"?: string,"outcome"?: string,"result_summary"?: string | null,"token_id"?: string | null,"tool_name"?: string,"transport"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "mcp_audit_log_token_same_user"
      columns: ["user_id","token_id"]
isOneToOne: false
      referencedRelation: "mcp_access_tokens"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"mcp_oauth_clients": {
                  Row: {
                    "client_id": string,"client_name": string | null,"created_at": string,"id": string,"redirect_uris": (string)[],"registration_ip_hash": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": string,"client_name"?: string | null,"created_at"?: string,"id"?: string,"redirect_uris": (string)[],"registration_ip_hash"?: string | null
                  }
                  Update: {
                    "client_id"?: string,"client_name"?: string | null,"created_at"?: string,"id"?: string,"redirect_uris"?: (string)[],"registration_ip_hash"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"mcp_oauth_codes": {
                  Row: {
                    "client_id": string,"code_challenge": string,"code_challenge_method": string,"code_hash": string,"created_at": string,"expires_at": string,"id": string,"redirect_uri": string,"resource": string | null,"scopes": (string)[],"used_at": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": string,"code_challenge": string,"code_challenge_method": string,"code_hash": string,"created_at"?: string,"expires_at": string,"id"?: string,"redirect_uri": string,"resource"?: string | null,"scopes": (string)[],"used_at"?: string | null,"user_id": string
                  }
                  Update: {
                    "client_id"?: string,"code_challenge"?: string,"code_challenge_method"?: string,"code_hash"?: string,"created_at"?: string,"expires_at"?: string,"id"?: string,"redirect_uri"?: string,"resource"?: string | null,"scopes"?: (string)[],"used_at"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "mcp_oauth_codes_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "mcp_oauth_clients"
      referencedColumns: ["client_id"]
    }
                  ]
                },"mcp_oauth_refresh_tokens": {
                  Row: {
                    "access_token_id": string,"client_id": string,"created_at": string,"id": string,"rotated_at": string | null,"token_hash": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "access_token_id": string,"client_id": string,"created_at"?: string,"id"?: string,"rotated_at"?: string | null,"token_hash": string,"user_id": string
                  }
                  Update: {
                    "access_token_id"?: string,"client_id"?: string,"created_at"?: string,"id"?: string,"rotated_at"?: string | null,"token_hash"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "mcp_oauth_refresh_tokens_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "mcp_oauth_clients"
      referencedColumns: ["client_id"]
    },{
      foreignKeyName: "mcp_oauth_refresh_tokens_token_same_user"
      columns: ["user_id","access_token_id"]
isOneToOne: false
      referencedRelation: "mcp_access_tokens"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"mcp_rate_limit_buckets": {
                  Row: {
                    "bucket_key": string,"hits": number,"window_start": string
                  }
                  ComputedFields: never
                  Insert: {
                    "bucket_key": string,"hits"?: number,"window_start": string
                  }
                  Update: {
                    "bucket_key"?: string,"hits"?: number,"window_start"?: string
                  }
                  Relationships: [
                    
                  ]
                },"pending_storage_deletions": {
                  Row: {
                    "attempts": number,"created_at": string,"id": string,"last_error": string | null,"max_attempts": number,"storage_path": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempts"?: number,"created_at"?: string,"id"?: string,"last_error"?: string | null,"max_attempts"?: number,"storage_path": string,"user_id": string
                  }
                  Update: {
                    "attempts"?: number,"created_at"?: string,"id"?: string,"last_error"?: string | null,"max_attempts"?: number,"storage_path"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"profiles": {
                  Row: {
                    "ai_monthly_spend_cap_usd": number | null,"created_at": string,"display_name": string | null,"onboarding_completed": boolean,"timezone": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "ai_monthly_spend_cap_usd"?: number | null,"created_at"?: string,"display_name"?: string | null,"onboarding_completed"?: boolean,"timezone"?: string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "ai_monthly_spend_cap_usd"?: number | null,"created_at"?: string,"display_name"?: string | null,"onboarding_completed"?: boolean,"timezone"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"push_subscriptions": {
                  Row: {
                    "auth_key": string,"created_at": string,"endpoint": string,"id": string,"p256dh": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "auth_key": string,"created_at"?: string,"endpoint": string,"id"?: string,"p256dh": string,"user_id"?: string
                  }
                  Update: {
                    "auth_key"?: string,"created_at"?: string,"endpoint"?: string,"id"?: string,"p256dh"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"reader_highlights": {
                  Row: {
                    "book_id": string,"created_at": string,"end_word": number,"id": string,"note": string | null,"start_word": number,"text": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "book_id": string,"created_at"?: string,"end_word": number,"id"?: string,"note"?: string | null,"start_word": number,"text": string,"user_id"?: string
                  }
                  Update: {
                    "book_id"?: string,"created_at"?: string,"end_word"?: number,"id"?: string,"note"?: string | null,"start_word"?: number,"text"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "reader_highlights_book_fk"
      columns: ["user_id","book_id"]
isOneToOne: false
      referencedRelation: "books"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"reader_positions": {
                  Row: {
                    "book_id": string,"client_updated_at": string,"updated_at": string,"user_id": string,"word_index": number,"wpm": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "book_id": string,"client_updated_at": string,"updated_at"?: string,"user_id"?: string,"word_index": number,"wpm"?: number | null
                  }
                  Update: {
                    "book_id"?: string,"client_updated_at"?: string,"updated_at"?: string,"user_id"?: string,"word_index"?: number,"wpm"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "reader_positions_book_fk"
      columns: ["user_id","book_id"]
isOneToOne: true
      referencedRelation: "books"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"reader_sessions": {
                  Row: {
                    "avg_wpm": number | null,"book_id": string,"ended_at": string,"id": string,"local_date": string,"mode": string,"started_at": string,"user_id": string,"words_read": number
                  }
                  ComputedFields: never
                  Insert: {
                    "avg_wpm"?: number | null,"book_id": string,"ended_at": string,"id"?: string,"local_date": string,"mode": string,"started_at": string,"user_id"?: string,"words_read": number
                  }
                  Update: {
                    "avg_wpm"?: number | null,"book_id"?: string,"ended_at"?: string,"id"?: string,"local_date"?: string,"mode"?: string,"started_at"?: string,"user_id"?: string,"words_read"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "reader_sessions_book_fk"
      columns: ["user_id","book_id"]
isOneToOne: false
      referencedRelation: "books"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"reviews": {
                  Row: {
                    "ai_feedback": string | null,"ai_suggested_rating": number | null,"answered_text": string | null,"book_id": string,"card_id": string,"confidence": Database["public"]['Enums']["confidence_level"] | null,"difficulty_after": number | null,"difficulty_before": number | null,"elapsed_ms": number | null,"id": string,"learning_steps_after": number,"practice_id": string | null,"rating": number,"request_retention": number,"reviewed_at": string,"scheduled_days": number | null,"session_id": string | null,"stability_after": number | null,"stability_before": number | null,"state_after": Database["public"]['Enums']["fsrs_state"],"state_before": Database["public"]['Enums']["fsrs_state"] | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "ai_feedback"?: string | null,"ai_suggested_rating"?: number | null,"answered_text"?: string | null,"book_id": string,"card_id": string,"confidence"?: Database["public"]['Enums']["confidence_level"] | null,"difficulty_after"?: number | null,"difficulty_before"?: number | null,"elapsed_ms"?: number | null,"id"?: string,"learning_steps_after": number,"practice_id"?: string | null,"rating": number,"request_retention": number,"reviewed_at"?: string,"scheduled_days"?: number | null,"session_id"?: string | null,"stability_after"?: number | null,"stability_before"?: number | null,"state_after": Database["public"]['Enums']["fsrs_state"],"state_before"?: Database["public"]['Enums']["fsrs_state"] | null,"user_id": string
                  }
                  Update: {
                    "ai_feedback"?: string | null,"ai_suggested_rating"?: number | null,"answered_text"?: string | null,"book_id"?: string,"card_id"?: string,"confidence"?: Database["public"]['Enums']["confidence_level"] | null,"difficulty_after"?: number | null,"difficulty_before"?: number | null,"elapsed_ms"?: number | null,"id"?: string,"learning_steps_after"?: number,"practice_id"?: string | null,"rating"?: number,"request_retention"?: number,"reviewed_at"?: string,"scheduled_days"?: number | null,"session_id"?: string | null,"stability_after"?: number | null,"stability_before"?: number | null,"state_after"?: Database["public"]['Enums']["fsrs_state"],"state_before"?: Database["public"]['Enums']["fsrs_state"] | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "reviews_book_id_fkey"
      columns: ["user_id","book_id"]
isOneToOne: false
      referencedRelation: "books"
      referencedColumns: ["user_id","id"]
    },{
      foreignKeyName: "reviews_card_id_fkey"
      columns: ["user_id","card_id"]
isOneToOne: false
      referencedRelation: "cards"
      referencedColumns: ["user_id","id"]
    },{
      foreignKeyName: "reviews_session_id_fkey"
      columns: ["user_id","session_id"]
isOneToOne: false
      referencedRelation: "study_sessions"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"self_explanations": {
                  Row: {
                    "created_at": string,"id": string,"lesson_id": string,"prompt": string,"response": string | null,"session_id": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"lesson_id": string,"prompt": string,"response"?: string | null,"session_id"?: string | null,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"lesson_id"?: string,"prompt"?: string,"response"?: string | null,"session_id"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "self_explanations_lesson_id_fkey"
      columns: ["user_id","lesson_id"]
isOneToOne: false
      referencedRelation: "lessons"
      referencedColumns: ["user_id","id"]
    },{
      foreignKeyName: "self_explanations_session_id_fkey"
      columns: ["user_id","session_id"]
isOneToOne: false
      referencedRelation: "study_sessions"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"source_chunks": {
                  Row: {
                    "book_id": string,"embedding": string | null,"embedding_model": string | null,"id": string,"page_end": number | null,"page_start": number | null,"section_id": string | null,"sort_order": number,"text": string,"token_count": number | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "book_id": string,"embedding"?: string | null,"embedding_model"?: string | null,"id"?: string,"page_end"?: number | null,"page_start"?: number | null,"section_id"?: string | null,"sort_order"?: number,"text": string,"token_count"?: number | null,"user_id": string
                  }
                  Update: {
                    "book_id"?: string,"embedding"?: string | null,"embedding_model"?: string | null,"id"?: string,"page_end"?: number | null,"page_start"?: number | null,"section_id"?: string | null,"sort_order"?: number,"text"?: string,"token_count"?: number | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "source_chunks_book_id_fkey"
      columns: ["user_id","book_id"]
isOneToOne: false
      referencedRelation: "books"
      referencedColumns: ["user_id","id"]
    },{
      foreignKeyName: "source_chunks_section_id_fkey"
      columns: ["user_id","section_id"]
isOneToOne: false
      referencedRelation: "book_sections"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"sources": {
                  Row: {
                    "book_id": string,"id": string,"kind": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "book_id": string,"id"?: string,"kind": string,"user_id": string
                  }
                  Update: {
                    "book_id"?: string,"id"?: string,"kind"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "sources_book_id_fkey"
      columns: ["user_id","book_id"]
isOneToOne: false
      referencedRelation: "books"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"study_sessions": {
                  Row: {
                    "cards_reviewed": number | null,"created_at": string,"ended_at": string | null,"id": string,"local_date": string,"new_cards_introduced": number | null,"started_at": string,"study_methods": (string)[],"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "cards_reviewed"?: number | null,"created_at"?: string,"ended_at"?: string | null,"id"?: string,"local_date": string,"new_cards_introduced"?: number | null,"started_at"?: string,"study_methods"?: (string)[],"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "cards_reviewed"?: number | null,"created_at"?: string,"ended_at"?: string | null,"id"?: string,"local_date"?: string,"new_cards_introduced"?: number | null,"started_at"?: string,"study_methods"?: (string)[],"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"ulm_weekly_recaps": {
                  Row: {
                    "created_at": string,"id": string,"overall_retention_pct": number,"strongest_book_id": string | null,"strongest_book_title": string | null,"trend": string,"user_id": string,"weakest_book_id": string | null,"weakest_book_title": string | null,"week_start": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"overall_retention_pct": number,"strongest_book_id"?: string | null,"strongest_book_title"?: string | null,"trend": string,"user_id"?: string,"weakest_book_id"?: string | null,"weakest_book_title"?: string | null,"week_start": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"overall_retention_pct"?: number,"strongest_book_id"?: string | null,"strongest_book_title"?: string | null,"trend"?: string,"user_id"?: string,"weakest_book_id"?: string | null,"weakest_book_title"?: string | null,"week_start"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "ulm_weekly_recaps_strongest_book_same_user"
      columns: ["user_id","strongest_book_id"]
isOneToOne: false
      referencedRelation: "books"
      referencedColumns: ["user_id","id"]
    },{
      foreignKeyName: "ulm_weekly_recaps_weakest_book_same_user"
      columns: ["user_id","weakest_book_id"]
isOneToOne: false
      referencedRelation: "books"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"user_ai_preferences": {
                  Row: {
                    "created_at": string,"model_tier": string,"provider": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"model_tier"?: string,"provider"?: string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"model_tier"?: string,"provider"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"user_api_keys": {
                  Row: {
                    "created_at": string,"encrypted_key": string,"key_last4": string,"label": string | null,"provider": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"encrypted_key": string,"key_last4": string,"label"?: string | null,"provider": string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"encrypted_key"?: string,"key_last4"?: string,"label"?: string | null,"provider"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"user_context": {
                  Row: {
                    "businesses": string,"goals": string,"role": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "businesses"?: string,"goals"?: string,"role"?: string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "businesses"?: string,"goals"?: string,"role"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"user_settings": {
                  Row: {
                    "ai_grading_enabled": boolean,"daily_new_limit": number,"desired_retention": number,"notification_enabled": boolean,"notification_time": string,"reader_daily_word_goal": number | null,"reader_focal_lines": boolean,"reader_font_scale": number,"reader_speech_rate": number,"reader_theme": string,"reader_voice_uri": string | null,"reader_wpm": number,"session_target_minutes": number,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "ai_grading_enabled"?: boolean,"daily_new_limit"?: number,"desired_retention"?: number,"notification_enabled"?: boolean,"notification_time"?: string,"reader_daily_word_goal"?: number | null,"reader_focal_lines"?: boolean,"reader_font_scale"?: number,"reader_speech_rate"?: number,"reader_theme"?: string,"reader_voice_uri"?: string | null,"reader_wpm"?: number,"session_target_minutes"?: number,"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "ai_grading_enabled"?: boolean,"daily_new_limit"?: number,"desired_retention"?: number,"notification_enabled"?: boolean,"notification_time"?: string,"reader_daily_word_goal"?: number | null,"reader_focal_lines"?: boolean,"reader_font_scale"?: number,"reader_speech_rate"?: number,"reader_theme"?: string,"reader_voice_uri"?: string | null,"reader_wpm"?: number,"session_target_minutes"?: number,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"user_stats": {
                  Row: {
                    "current_streak": number,"freezes_available": number,"freezes_used_total": number,"last_session_date": string | null,"longest_streak": number,"sessions_this_week": number,"total_reviews": number,"total_sessions": number,"user_id": string,"week_start_date": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "current_streak"?: number,"freezes_available"?: number,"freezes_used_total"?: number,"last_session_date"?: string | null,"longest_streak"?: number,"sessions_this_week"?: number,"total_reviews"?: number,"total_sessions"?: number,"user_id"?: string,"week_start_date"?: string | null
                  }
                  Update: {
                    "current_streak"?: number,"freezes_available"?: number,"freezes_used_total"?: number,"last_session_date"?: string | null,"longest_streak"?: number,"sessions_this_week"?: number,"total_reviews"?: number,"total_sessions"?: number,"user_id"?: string,"week_start_date"?: string | null
                  }
                  Relationships: [
                    
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "answer_book_test":
{ Args: { "p_answered_text": string,"p_card_id": string,"p_elapsed_ms": number,"p_next_state": Json,"p_rating": number,"p_test_id": string }; Returns: Json } | { Args: { "p_answered_text": string,"p_card_id": string,"p_confidence": Database["public"]['Enums']["confidence_level"],"p_elapsed_ms": number,"p_next_state": Json,"p_rating": number,"p_test_id": string }; Returns: Json },
"book_test_ideas":
{ Args: { "p_book_id": string }; Returns: { "learned": boolean,"lesson_id": string }[] },
"book_test_overview":
{ Args: { "p_book_id": string }; Returns: Json },
"claim_pair_search":
{ Args: { "p_claim": string }; Returns: string },
"release_pair_search":
{ Args: { "p_claim": string }; Returns: undefined },
"save_pair_comparisons":
{ Args: { "p_claim": string,"p_rows": Json }; Returns: string },
"claim_comparison":
{ Args: { "p_anchor": string,"p_claim": string }; Returns: string },
"claim_prerequisites":
{ Args: { "p_book_id": string,"p_claim": string }; Returns: string },
"release_comparison":
{ Args: { "p_anchor": string,"p_claim": string }; Returns: undefined },
"release_prerequisites":
{ Args: { "p_book_id": string,"p_claim": string }; Returns: undefined },
"save_comparison":
{ Args: { "p_anchor": string,"p_claim": string,"p_rows": Json,"p_stance": string }; Returns: string },
"save_prerequisites":
{ Args: { "p_book_id": string,"p_claim": string,"p_dropped": number,"p_lessons": string[],"p_links": Json }; Returns: string },
"make_group":
{ Args: { "p_name": string,"p_shown_name": string }; Returns: string },
"join_group":
{ Args: { "p_code": string,"p_shown_name": string }; Returns: string | null },
"leave_group":
{ Args: { "p_group": string }; Returns: undefined },
"group_code":
{ Args: { "p_group": string }; Returns: string | null },
"change_group_code":
{ Args: { "p_group": string }; Returns: string },
"remove_group_member":
{ Args: { "p_group": string,"p_user": string }; Returns: undefined },
"set_group_points":
{ Args: { "p_group": string,"p_show": boolean,"p_points": number,"p_points_week": number }; Returns: undefined },
"refresh_group_points":
{ Args: { "p_points": number,"p_points_week": number }; Returns: undefined },
"set_group_reading":
{ Args: { "p_group": string,"p_show": boolean }; Returns: undefined },
"set_group_activity":
{ Args: { "p_points": number | null,"p_points_week": number | null,"p_points_month": number | null,"p_reading_title": string | null,"p_reading_pct": number | null,"p_words_today": number | null }; Returns: undefined },
"share_group_book":
{ Args: { "p_group": string,"p_book": string }; Returns: number },
"unshare_group_book":
{ Args: { "p_group": string,"p_book": string }; Returns: undefined },
"claim_ranking":
{ Args: { "p_book_id": string,"p_claim": string }; Returns: string },
"release_ranking":
{ Args: { "p_book_id": string,"p_claim": string }; Returns: undefined },
"save_ranking":
{ Args: { "p_book_id": string,"p_claim": string,"p_lowered": number,"p_rows": Json }; Returns: string },
"save_recall":
{ Args: { "p_book_id": string,"p_id": string,"p_written": string }; Returns: string },
            "start_book_test":
{ Args: { "p_book_id": string }; Returns: string },
            "advance_ingestion_cursor":
{ Args: { "p_expected_attempt": number,"p_expected_chunk_index": number,"p_expected_stage": Database["public"]['Enums']["ingest_stage"],"p_job_id": string,"p_next_chunk_index": number,"p_next_stage": Database["public"]['Enums']["ingest_stage"] }; Returns: {
              "book_id": string,
"consecutive_skipped_positions": number,
"created_at": string,
"cursor_attempt": number,
"cursor_chunk_index": number | null,
"id": string,
"last_error": string | null,
"leased_until": string | null,
"max_attempts": number,
"reingest": boolean,
"skipped_positions": number,
"stage": Database["public"]['Enums']["ingest_stage"],
"updated_at": string,
"user_id": string,
"waiting_on_agent_since": string | null
            }
                          SetofOptions: {
        from: "*"
        to: "ingestion_jobs"
        isOneToOne: true
        isSetofReturn: false
      } },
"apply_agent_feedback_note":
{ Args: { "p_feedback": string,"p_follow_ups": Json,"p_job_id": string,"p_rating": number }; Returns: number
                           },
"begin_agent_job_submit":
{ Args: { "p_id": string,"p_token_id": string }; Returns: Json
                           },
"book_is_deleted":
{ Args: { "p_book_id": string }; Returns: boolean
                           },
"cancel_agent_job":
{ Args: { "p_id": string }; Returns: number
                           },
"cancel_book_agent_work":
{ Args: { "p_book_id": string }; Returns: number
                           },
"claim_agent_jobs":
{ Args: { "p_id": string,"p_kind": string,"p_limit": number,"p_token_id": string }; Returns: {
              "attempts": number,"id": string,"input": Json,"kind": string,"lease_until": string,"subject_id": string,"subject_type": string
            }[]
                           },
"claim_ingestion_job":
{ Args: Record<PropertyKey, never>; Returns: {
              "book_id": string,
"consecutive_skipped_positions": number,
"created_at": string,
"cursor_attempt": number,
"cursor_chunk_index": number | null,
"id": string,
"last_error": string | null,
"leased_until": string | null,
"max_attempts": number,
"reingest": boolean,
"skipped_positions": number,
"stage": Database["public"]['Enums']["ingest_stage"],
"updated_at": string,
"user_id": string,
"waiting_on_agent_since": string | null
            }
                          SetofOptions: {
        from: "*"
        to: "ingestion_jobs"
        isOneToOne: true
        isSetofReturn: false
      } },
"complete_agent_job":
{ Args: { "p_id": string,"p_result": Json }; Returns: number
                           },
"complete_session":
{ Args: { "p_book_strengths"?: Json,"p_session_id": string }; Returns: Json
                           },
"confirm_storage_deleted":
{ Args: { "p_storage_path": string }; Returns: undefined
                           },
"consume_key_check":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"consume_agent_job":
{ Args: { "p_id": string }; Returns: number
                           },
"count_feature_open":
{ Args: { "p_day": string,"p_feature": string }; Returns: undefined
                           },
"delete_book":
{ Args: { "p_book_id": string }; Returns: Json
                           },
"enqueue_agent_job":
{ Args: { "p_input": Json,"p_input_chars": number,"p_kind": string,"p_subject_id": string,"p_subject_type": string }; Returns: string
                           },
"enqueue_book_stage_jobs":
{ Args: { "p_book_id": string,"p_stage": string,"p_units": Json,"p_user_id": string }; Returns: number
                           },
"fail_agent_job":
{ Args: { "p_id": string,"p_reason": string,"p_token_id": string }; Returns: number
                           },
"get_session_queue":
{ Args: { "p_limit_due": number,"p_limit_new": number }; Returns: {
              "book_id": string,"card_id": string,"queue_position": number,"reason": string
            }[]
                           },
"get_vault_secrets":
{ Args: { "secret_names": (string)[] }; Returns: {
              "decrypted_secret": string,"name": string
            }[]
                           },
"kick_ingestion_driver":
{ Args: { "p_hop": number }; Returns: boolean
                           },
"mark_feedback_note_seen":
{ Args: { "p_id": string }; Returns: number
                           },
"match_source_chunks":
{ Args: { "p_embedding_model": string,"p_match_count"?: number,"p_query_embedding": string }; Returns: {
              "book_id": string,"book_title": string,"id": string,"page_end": number,"page_start": number,"similarity": number,"text": string
            }[]
                           },
"note_feed_seen":
{ Args: { "p_lessons": (string)[] }; Returns: number
                           },
"mcp_oauth_prune_stale_clients":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"mcp_oauth_refresh_grant":
{ Args: { "p_expires_at": string,"p_label": string,"p_new_access_token_hash": string,"p_new_access_token_last4": string,"p_new_refresh_token_hash": string,"p_refresh_token_hash": string }; Returns: Json
                           },
"mcp_rate_limit_consume":
{ Args: { "p_keys": (string)[],"p_limits": (number)[],"p_window_seconds": number }; Returns: Json
                           },
"mcp_rate_limit_note_failure":
{ Args: { "p_key": string,"p_limit": number,"p_window_seconds": number }; Returns: Json
                           },
"mcp_rate_limit_prune":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"park_ingestion_job":
{ Args: { "p_expected_attempt": number,"p_expected_chunk_index": number,"p_expected_stage": Database["public"]['Enums']["ingest_stage"],"p_job_id": string }; Returns: {
              "book_id": string,
"consecutive_skipped_positions": number,
"created_at": string,
"cursor_attempt": number,
"cursor_chunk_index": number | null,
"id": string,
"last_error": string | null,
"leased_until": string | null,
"max_attempts": number,
"reingest": boolean,
"skipped_positions": number,
"stage": Database["public"]['Enums']["ingest_stage"],
"updated_at": string,
"user_id": string,
"waiting_on_agent_since": string | null
            }
                          SetofOptions: {
        from: "*"
        to: "ingestion_jobs"
        isOneToOne: true
        isSetofReturn: false
      } },
"purge_user_data":
{ Args: { "p_paths"?: string[],"p_user_id": string }; Returns: undefined
                           },
"reader_save_position":
{ Args: { "p_book_id": string,"p_client_updated_at": string,"p_word_index": number,"p_wpm": number }; Returns: number
                           },
"reject_agent_job_submit":
{ Args: { "p_error": string,"p_id": string }; Returns: number
                           },
"restore_book":
{ Args: { "p_book_id": string }; Returns: {
              "author": string | null,
"cover_hue": number | null,
"created_at": string,
"deck_completed_at": string | null,
"deleted_at": string | null,
"error_message": string | null,
"file_path": string | null,
"file_size_bytes": number | null,
"id": string,
"ingestion_mode": string,
"lesson_count": number,
"milestone_80_at": string | null,
"page_count": number | null,
"progress_pct": number,
"reader_doc_version": number | null,
"reader_error": string | null,
"reader_source": string | null,
"reader_source_url": string | null,
"reader_status": string,
"reader_word_count": number | null,
"ready_at": string | null,
"stage": Database["public"]['Enums']["ingest_stage"],
"status": Database["public"]['Enums']["book_status"],
"title": string,
"user_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "books"
        isOneToOne: true
        isSetofReturn: false
      } },
"retry_book_ingestion":
{ Args: { "p_book_id": string }; Returns: string
                           },
"skip_ingestion_cursor_position":
{ Args: { "p_expected_attempt": number,"p_expected_chunk_index": number,"p_expected_stage": Database["public"]['Enums']["ingest_stage"],"p_job_id": string,"p_next_chunk_index": number,"p_next_stage": Database["public"]['Enums']["ingest_stage"],"p_skip_reason": string }; Returns: {
              "book_id": string,
"consecutive_skipped_positions": number,
"created_at": string,
"cursor_attempt": number,
"cursor_chunk_index": number | null,
"id": string,
"last_error": string | null,
"leased_until": string | null,
"max_attempts": number,
"reingest": boolean,
"skipped_positions": number,
"stage": Database["public"]['Enums']["ingest_stage"],
"updated_at": string,
"user_id": string,
"waiting_on_agent_since": string | null
            }
                          SetofOptions: {
        from: "*"
        to: "ingestion_jobs"
        isOneToOne: true
        isSetofReturn: false
      } },
"start_session":
{ Args: { "p_local_date": string }; Returns: {
              "cards_reviewed": number | null,
"created_at": string,
"ended_at": string | null,
"id": string,
"local_date": string,
"new_cards_introduced": number | null,
"started_at": string,
"study_methods": (string)[],
"updated_at": string,
"user_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "study_sessions"
        isOneToOne: true
        isSetofReturn: false
      } },
"submit_offline_review":
{ Args: { "p_card_id": string,"p_elapsed_ms": number,"p_next_state": Json,"p_practice_id": string,"p_rating": number,"p_reviewed_at": string }; Returns: string },
"submit_review":
{ Args: { "p_ai_feedback": string,"p_ai_suggested_rating": number,"p_answered_text": string,"p_card_id": string,"p_confidence"?: Database["public"]['Enums']["confidence_level"],"p_elapsed_ms": number,"p_next_state": Json,"p_rating": number,"p_session_id": string }; Returns: {
              "ai_feedback": string | null,
"ai_suggested_rating": number | null,
"answered_text": string | null,
"book_id": string,
"card_id": string,
"confidence": Database["public"]['Enums']["confidence_level"] | null,
"difficulty_after": number | null,
"difficulty_before": number | null,
"elapsed_ms": number | null,
"id": string,
"learning_steps_after": number,
"practice_id": string | null,
"rating": number,
"request_retention": number,
"reviewed_at": string,
"scheduled_days": number | null,
"session_id": string | null,
"stability_after": number | null,
"stability_before": number | null,
"state_after": Database["public"]['Enums']["fsrs_state"],
"state_before": Database["public"]['Enums']["fsrs_state"] | null,
"user_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "reviews"
        isOneToOne: true
        isSetofReturn: false
      } },
"sweep_agent_jobs":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"unpark_ingestion_for_book":
{ Args: { "p_book_id": string }; Returns: number
                           }
          }
          Enums: {
            "book_status": "uploading"|"processing"|"ready"|"failed","confidence_level": "sure"|"think_so"|"guessing","evidence_strength": "author_anecdote"|"single_study"|"strong_research","extracted_by": "model"|"heuristic"|"seed","fsrs_state": "new"|"learning"|"review"|"relearning","ingest_stage": "queued"|"extracting_text"|"parsing_structure"|"chunking"|"embedding"|"extracting_lessons"|"merging"|"verifying_grounding"|"generating_cards"|"finalizing"|"done"|"failed","lesson_status": "active"|"archived"|"rejected","lesson_verdict": "adopted"|"abandoned"|"still_testing","prompt_type": "free_recall"|"application"|"cloze"|"why","relevance_floor_status": "not_checked"|"passed"|"failed"
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "public": {
          Enums: {
            "book_status": ["uploading", "processing", "ready", "failed"],"confidence_level": ["sure", "think_so", "guessing"],"evidence_strength": ["author_anecdote", "single_study", "strong_research"],"extracted_by": ["model", "heuristic", "seed"],"fsrs_state": ["new", "learning", "review", "relearning"],"ingest_stage": ["queued", "extracting_text", "parsing_structure", "chunking", "embedding", "extracting_lessons", "merging", "verifying_grounding", "generating_cards", "finalizing", "done", "failed"],"lesson_status": ["active", "archived", "rejected"],"lesson_verdict": ["adopted", "abandoned", "still_testing"],"prompt_type": ["free_recall", "application", "cloze", "why"],"relevance_floor_status": ["not_checked", "passed", "failed"]
          }
        }
} as const
