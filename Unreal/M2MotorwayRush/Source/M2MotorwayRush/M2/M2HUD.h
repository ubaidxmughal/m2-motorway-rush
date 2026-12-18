// M-2 Motorway Rush - on-screen HUD and menus.
#pragma once

#include "CoreMinimal.h"
#include "GameFramework/HUD.h"
#include "M2HUD.generated.h"

class AM2Director;

UCLASS()
class AM2HUD : public AHUD
{
	GENERATED_BODY()

public:
	virtual void DrawHUD() override;

private:
	void Text(const FString& S, float X, float Y, const FLinearColor& C, float Scale = 1.f, bool bCenter = false, bool bBig = false);
	void Panel(float X, float Y, float W, float H, const FLinearColor& C);
	void Bar(float X, float Y, float W, float H, float Fill, const FLinearColor& C);
	void DrawMenu(AM2Director* D);
	void DrawRace(AM2Director* D);
	void DrawBusted(AM2Director* D);
	void DrawResults(AM2Director* D);
	void DrawPause(AM2Director* D);
	void DrawPump(AM2Director* D);
	void DrawLeftMirror(AM2Director* D);

	TWeakObjectPtr<AM2Director> Director;
	float U = 1.f;   // UI scale
	float Clock = 0;
};
