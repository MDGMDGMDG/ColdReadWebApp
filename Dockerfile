FROM mcr.microsoft.com/dotnet/sdk:11.0 AS build
WORKDIR /src

COPY ["ColdReadWebApp.csproj", "./"]
RUN dotnet restore "ColdReadWebApp.csproj"
COPY . .
RUN dotnet publish "ColdReadWebApp.csproj" -c Release -o /app/publish --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:11.0 AS runtime
WORKDIR /app
ENV ASPNETCORE_HTTP_PORTS=8080
EXPOSE 8080
COPY --from=build /app/publish .
ENTRYPOINT ["dotnet", "ColdReadWebApp.dll"]
