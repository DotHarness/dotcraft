using DotCraft.Observatory.ClickHouse;
using DotCraft.Observatory.Endpoints;
using DotCraft.Observatory.Queries;
using Microsoft.Extensions.Options;

var builder = WebApplication.CreateBuilder(args);

builder.Services.Configure<ClickHouseOptions>(builder.Configuration.GetSection(ClickHouseOptions.SectionKey));
builder.Services.AddHttpClient<ClickHouseClient>((sp, http) =>
    http.BaseAddress = new Uri(sp.GetRequiredService<IOptions<ClickHouseOptions>>().Value.Endpoint));
builder.Services.AddTransient<UsageQueries>();
builder.Services.AddTransient<ModelCallQueries>();
builder.Services.AddTransient<TurnQueries>();
builder.Services.AddTransient<ToolQueries>();
builder.Services.AddTransient<PluginQueries>();
builder.Services.AddTransient<ConversationQueries>();

var app = builder.Build();

app.UseDefaultFiles();
app.UseStaticFiles();
app.MapObservatoryApi();
app.MapFallbackToFile("index.html");

app.Run();
