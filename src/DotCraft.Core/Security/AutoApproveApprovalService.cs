using DotCraft.Security.ShellCommands;
using DotCraft.Tools;

namespace DotCraft.Security;

/// <summary>
/// Approval service that grants all requests unconditionally.
/// Used for programmatic/trusted channels (e.g. API) where no interactive approver is available.
/// </summary>
public sealed class AutoApproveApprovalService : IApprovalService
{
    public Task<bool> RequestFileApprovalAsync(string operation, string path, ApprovalContext? context = null)
        => Approve();

    public Task<bool> RequestShellApprovalAsync(ShellApprovalRequest request, ApprovalContext? context = null)
        => Approve();

    public Task<bool> RequestResourceApprovalAsync(string kind, string operation, string target, ApprovalContext? context = null)
        => Approve();

    private static Task<bool> Approve()
    {
        ToolInvocationScope.ReportApproval(approved: true, "config");
        return Task.FromResult(true);
    }
}
