param(
  [string]$Spec = "openapi/ai-workspace.v1.yaml",
  [string]$OutDir = "sdk/generated"
)

npx @openapitools/openapi-generator-cli generate -i $Spec -g typescript-fetch -o "$OutDir/typescript"
npx @openapitools/openapi-generator-cli generate -i $Spec -g python -o "$OutDir/python"
