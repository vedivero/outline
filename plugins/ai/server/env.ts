import { IsInt, IsJSON, IsOptional, IsUrl, Min } from "class-validator";
import { Environment } from "@server/env";
import { Public } from "@server/utils/decorators/Public";
import environment from "@server/utils/environment";
import { CannotUseWithout } from "@server/utils/validators";

class AIPluginEnvironment extends Environment {
  /**
   * Base URL of an OpenAI-compatible API, ending before "/chat/completions",
   * e.g. "http://gpu-server:8000/v1" for vLLM or
   * "http://host.docker.internal:11434/v1" for Ollama.
   */
  @IsOptional()
  @IsUrl({
    protocols: ["http", "https"],
    require_protocol: true,
    require_tld: false,
  })
  @CannotUseWithout("AI_MODEL")
  public AI_BASE_URL = this.toOptionalString(
    environment.AI_BASE_URL
      ? environment.AI_BASE_URL.replace(/\/$/, "")
      : undefined
  );

  /**
   * The model name to request, e.g. "gpt-oss:20b".
   */
  @IsOptional()
  @CannotUseWithout("AI_BASE_URL")
  public AI_MODEL = this.toOptionalString(environment.AI_MODEL);

  /**
   * Optional bearer token sent to the model server.
   */
  @IsOptional()
  @CannotUseWithout("AI_BASE_URL")
  public AI_API_KEY = this.toOptionalString(environment.AI_API_KEY);

  /**
   * Optional JSON object merged into every chat completion request, used for
   * model specific options such as {"reasoning_effort":"low"}.
   */
  @IsOptional()
  @IsJSON()
  public AI_EXTRA_BODY = this.toOptionalString(environment.AI_EXTRA_BODY);

  /**
   * The maximum number of characters of document text sent to the model.
   */
  @IsOptional()
  @IsInt()
  @Min(1000)
  public AI_MAX_INPUT_CHARS =
    this.toOptionalNumber(environment.AI_MAX_INPUT_CHARS) ?? 30000;

  /**
   * Base URL of a SearXNG instance with the JSON format enabled, e.g.
   * "http://searxng:8080". When set, the AI chat can search the web.
   */
  @IsOptional()
  @IsUrl({
    protocols: ["http", "https"],
    require_protocol: true,
    require_tld: false,
  })
  @CannotUseWithout("AI_BASE_URL")
  public AI_SEARCH_URL = this.toOptionalString(
    environment.AI_SEARCH_URL
      ? environment.AI_SEARCH_URL.replace(/\/$/, "")
      : undefined
  );

  /**
   * Optional JSON object merged into chat requests made after web results
   * were added, e.g. {"reasoning_effort":"medium"} so that gpt-oss checks
   * the results more carefully. Other requests keep AI_EXTRA_BODY only.
   */
  @IsOptional()
  @IsJSON()
  public AI_SEARCH_EXTRA_BODY = this.toOptionalString(
    environment.AI_SEARCH_EXTRA_BODY
  );

  /**
   * The language code passed to the search engine, e.g. "ko".
   */
  @IsOptional()
  public AI_SEARCH_LANGUAGE =
    this.toOptionalString(environment.AI_SEARCH_LANGUAGE) ?? "ko";

  /**
   * Whether AI features are available, exposed to the client so that menus
   * are only shown when a model is configured.
   */
  @Public
  public AI_ENABLED = !!(environment.AI_BASE_URL && environment.AI_MODEL);
}

export default new AIPluginEnvironment();
