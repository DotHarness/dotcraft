# syntax=docker/dockerfile:1.7

FROM node:22-bookworm-slim AS web
WORKDIR /src
COPY desktop/src/renderer/styles/foundations/tokens.css desktop/src/renderer/styles/foundations/themes.css ./desktop/src/renderer/styles/foundations/
COPY desktop/resources/dotcraft.svg ./desktop/resources/
COPY src/DotCraft.Observatory/web/package.json src/DotCraft.Observatory/web/package-lock.json ./src/DotCraft.Observatory/web/
RUN cd src/DotCraft.Observatory/web && npm ci --no-audit --no-fund
COPY src/DotCraft.Observatory/web ./src/DotCraft.Observatory/web
RUN cd src/DotCraft.Observatory/web && npm run build

FROM mcr.microsoft.com/dotnet/sdk:10.0 AS api
WORKDIR /src
COPY src/DotCraft.Observatory/DotCraft.Observatory.csproj ./src/DotCraft.Observatory/
RUN dotnet restore src/DotCraft.Observatory/DotCraft.Observatory.csproj
COPY src/DotCraft.Observatory ./src/DotCraft.Observatory
COPY --from=web /src/src/DotCraft.Observatory/wwwroot ./src/DotCraft.Observatory/wwwroot
RUN dotnet publish src/DotCraft.Observatory/DotCraft.Observatory.csproj -c Release -o /out --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:10.0
WORKDIR /app
COPY --from=api /out ./
ENV ASPNETCORE_URLS=http://0.0.0.0:8080
EXPOSE 8080
USER $APP_UID
ENTRYPOINT ["dotnet", "DotCraft.Observatory.dll"]
