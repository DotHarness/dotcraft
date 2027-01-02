using System.Globalization;
using DotCraft.Sessions;
using Contract = DotCraft.Protocol.AppServer;

namespace DotCraft.AppServer;

internal sealed partial class ThreadRequestHandler
{
    private async Task<AppServerTypedResult<Contract.ThreadAttachmentListResult>> HandleThreadAttachmentListAsync(
        AppServerTypedRequest<Contract.ThreadAttachmentListParams> request,
        CancellationToken ct)
    {
        var p = request.Params;
        if (string.IsNullOrWhiteSpace(p.ThreadId))
            throw AppServerErrors.InvalidParams("'threadId' is required.");
        var cursor = DecodeAttachmentCursor(p.ThreadId, p.Cursor);
        var limit = (int)Math.Clamp(p.Limit ?? 25u, 1u, 100u);

        ThreadAttachmentPage page;
        try
        {
            page = await sessionService.ListThreadAttachmentsAsync(p.ThreadId, cursor, limit, ct);
        }
        catch (NotSupportedException ex)
        {
            throw AppServerErrors.Unsupported(ex.Message);
        }

        return AppServerTypedResult<Contract.ThreadAttachmentListResult>.FromResult(new()
        {
            Data = page.Data.Select(entry => new Contract.ThreadAttachment
            {
                Id = entry.Id,
                AttachmentType = entry.AttachmentType,
                IdentityKey = entry.IdentityKey,
                Payload = entry.Payload,
                CreatedAt = entry.CreatedAt
            }).ToArray(),
            NextCursor = page.NextCursor is { } next
                ? FormattableString.Invariant($"{p.ThreadId}|{next.CreatedAt}|{next.Id}")
                : null
        });
    }

    private static ThreadAttachmentCursor? DecodeAttachmentCursor(string threadId, string? cursor)
    {
        if (cursor is null)
            return null;
        if (cursor.Split('|', 4) is not [var owner, var timestamp, var id] || owner != threadId ||
            !long.TryParse(timestamp, NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture, out var createdAt) ||
            !Guid.TryParseExact(id, "D", out _))
            throw AppServerErrors.InvalidParams("Invalid thread attachment cursor.");

        return new ThreadAttachmentCursor(createdAt, id);
    }
}
