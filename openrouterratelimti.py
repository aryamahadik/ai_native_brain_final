import requests
import json

response = requests.get(
  url="https://openrouter.ai/api/v1/key",
  headers={
    "Authorization": f"Bearer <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>"
  }
)

print(json.dumps(response.json(), indent=2))
