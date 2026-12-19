namespace DotCraft.Agents;

internal readonly record struct OpenAIErrorCode(string Value)
{
    public static readonly OpenAIErrorCode ServerError = new("server_error");
    public static readonly OpenAIErrorCode RateLimitExceeded = new("rate_limit_exceeded");
    public static readonly OpenAIErrorCode SlowDown = new("slow_down");
    public static readonly OpenAIErrorCode OrganizationUsageLimitExceeded = new("organization_usage_limit_exceeded");
    public static readonly OpenAIErrorCode ServerIsOverloaded = new("server_is_overloaded");
    public static readonly OpenAIErrorCode InsufficientSystemResource = new("insufficient_system_resource");
    public static readonly OpenAIErrorCode TurnRateLimitExceeded = new("turn_rate_limit_exceeded");
    public static readonly OpenAIErrorCode ModelNotFound = new("model_not_found");
    public static readonly OpenAIErrorCode ConnectionLimitReached = new("websocket_connection_limit_reached");
    public static readonly OpenAIErrorCode PreviousResponseNotFound = new("previous_response_not_found");

    public bool RequiresReconnect => this == ConnectionLimitReached || this == PreviousResponseNotFound;

    public ProviderFailureKind? RejectionKind => Value switch
    {
        "context_length_exceeded" => ProviderFailureKind.ContextWindowExceeded,
        "insufficient_quota" or "credit_balance_exhausted" or "usage_not_included" or "budget_reached"
            or "api_key_spend_limit_exceeded" or "project_spend_limit_exceeded" or "organization_spend_limit_exceeded"
            => ProviderFailureKind.UsageLimitExceeded,
        "policy_capacity_unavailable" => ProviderFailureKind.ServerOverloaded,
        "daybreak_red_strong_session_required" => ProviderFailureKind.Unauthorized,
        "invalid_prompt" or "misalignment_policy_violation" or "inference_hook_denied"
            or "invalid_access_program" or "unsupported_access_program" or "access_program_not_enabled"
            or "content_policy_violation" or "bio_policy" or "cyber_policy" or "flex_unavailable"
            or "audio_too_large" or "audio_too_short" or "invalid_audio" or "invalid_audio_data"
            or "invalid_audio_format" or "missing_audio_sample_rate" => ProviderFailureKind.BadRequest,
        _ when this == ServerIsOverloaded => ProviderFailureKind.ServerOverloaded,
        _ when this == ModelNotFound => ProviderFailureKind.BadRequest,
        _ => null
    };

    public override string ToString() => Value;

    public bool MentionedIn(string detail) => ProviderFailureParsing.Mentions(detail, Value);
}
