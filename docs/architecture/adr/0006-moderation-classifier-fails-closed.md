# ADR 0006: AI moderation is optional, advisory and fails closed

Status: Accepted (2026-11-29)

## Context
Irreversible storage needs strong pre-publication review (Section 14) but AI moderation is not infallible.

## Decision
The classifier interface is provider-agnostic. The optional implementation uses Claude through the official Anthropic SDK with structured output, treats submissions as untrusted data, and throws on any error, refusal or truncation, which routes the submission to human review. No server-side model fallback is used, because a refusal is itself a reason for a human to look. The classifier never rejects a message by itself. Production auto-approval requires a working classifier.

## Consequences
Unavailability of the AI provider slows publication but never lets unreviewed content through.
