from dataclasses import dataclass

from fastapi import HTTPException


@dataclass(frozen=True)
class Skill:
    name: str
    instructions: str
    reference_tool: dict | None


class Skills:
    def __init__(self, db):
        self.db = db

    async def listing(self):
        pool = self.db.pool
        if pool is None:
            return {"skills": [], "configured": False}
        rows = await pool.fetch("SELECT name,description FROM mac_ai.skills WHERE enabled ORDER BY name LIMIT 100")
        return {"skills": [dict(row) for row in rows], "configured": True}

    async def resolve(self, name):
        pool = self.db.require()
        instructions = await pool.fetchval("SELECT instructions FROM mac_ai.skills WHERE name=$1 AND enabled", name)
        if instructions is None:
            raise HTTPException(404, "Skill is not available")
        row = await pool.fetchrow(
            "SELECT t.name,t.description,t.input_schema FROM mac_ai.tools t JOIN mac_ai.skill_tools st "
            "ON st.tool_name=t.name WHERE st.skill_name=$1 AND t.name='read_skill_reference' AND t.enabled",
            name,
        )
        reference_tool = None
        if row:
            reference_tool = {
                "type": "function",
                "function": {
                    "name": row["name"],
                    "description": row["description"],
                    "parameters": row["input_schema"],
                },
            }
        return Skill(name, instructions, reference_tool)

    async def reference(self, skill, path):
        return await self.db.require().fetchval(
            "SELECT content FROM mac_ai.skill_resources WHERE skill_name=$1 AND path=$2",
            skill,
            path,
        )
