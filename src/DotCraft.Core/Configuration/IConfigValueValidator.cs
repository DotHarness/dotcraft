namespace DotCraft.Configuration;

public interface IConfigValueValidator
{
    /// <summary>Returns a validation error without including user-supplied values, or null if valid.</summary>
    string? Validate();
}
