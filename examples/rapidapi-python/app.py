import os
import requests

HOST = "twitter-x-api8.p.rapidapi.com"
KEY = os.environ.get("RAPIDAPI_KEY")

if not KEY:
    raise RuntimeError("Set RAPIDAPI_KEY before running this example.")


def api(path, **params):
    response = requests.get(
        f"https://{HOST}{path}",
        params=params,
        headers={"x-rapidapi-host": HOST, "x-rapidapi-key": KEY},
        timeout=30,
    )
    response.raise_for_status()
    return response.json()


profile = api("/user/by-username", username="elonmusk")
print(profile["data"])
